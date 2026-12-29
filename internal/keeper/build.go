package keeper

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/internal/durablefs"
	"kami/internal/keeper/protocol"
)

const (
	sourceFolder = "/kami/source" // in the image of a Host
	checkFolder  = "/work"
	maxSource    = 1 << 30
	buildTime    = 3 * time.Hour // for everything; small computers are slow
	checkName    = "kami-check"
	keptVersions = 6
)

// workshop makes one version at a time, because each needs most of the computer.
type workshop struct {
	account string
	build   protocol.Build
	stop    context.CancelFunc
	ended   chan struct{}
}

// errAnother tells the Host to come back later.
var errAnother = errors.New("another version is being made")

// Build begins to make a version from the source in an archive. Status tells how far it is.
// With anyway it is made even if checks fail, and with on it is built on a newer release that
// the account has fetched.
func (s *Service) Build(account, id, title string, anyway bool, on string, archive io.Reader) error {
	if !accountName.MatchString(id) || id == Factory {
		return errors.New("a version needs an ID of small letters and digits")
	}
	base, err := s.releaseFor(account, on)
	if err != nil {
		return err
	}
	if a := s.store.Read().Accounts[account]; a != nil {
		if _, known := a.version(id); known {
			return errors.New("there is such a version already")
		}
	}
	folder := filepath.Join(s.at.folder, "build")
	path := filepath.Join(folder, "source.tar")
	taken, err := s.begin(account, id, protocol.BuildChecking, func(ctx context.Context, w *workshop) error {
		defer os.RemoveAll(folder)
		return s.make(ctx, w, title, anyway, base, path)
	}, func() error {
		if err := errors.Join(os.RemoveAll(folder), durablefs.EnsureDirectory(folder)); err != nil {
			return err
		}
		return receive(archive, path)
	})
	if err == nil && !taken { // The Host asks again after it was started again.
		_, _ = io.Copy(io.Discard, io.LimitReader(archive, maxSource))
	}
	return err
}

func receive(archive io.Reader, path string) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	n, err := io.Copy(file, io.LimitReader(archive, maxSource))
	if err = errors.Join(err, file.Close()); err == nil && n == maxSource {
		err = errors.New("the source is too large")
	}
	return err
}

// begin starts the work on a version, after what prepares it. It reports false if that work
// is under way already.
func (s *Service) begin(account, id, state string, do func(context.Context, *workshop) error, before ...func() error) (bool, error) {
	s.building.Lock()
	defer s.building.Unlock()
	if w := s.shop; w != nil {
		select {
		case <-w.ended:
		default:
			if w.account == account && w.build.Version == id {
				return false, nil
			}
			return false, errAnother
		}
	}
	for _, prepare := range before {
		if err := prepare(); err != nil {
			return false, err
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), buildTime)
	w := &workshop{account: account, build: protocol.Build{Version: id, State: state}, stop: cancel, ended: make(chan struct{})}
	s.shop = w
	go func() {
		defer close(w.ended)
		defer cancel()
		err := do(ctx, w)
		if err != nil {
			if errors.Is(ctx.Err(), context.Canceled) {
				err = errors.New("it was stopped")
			} else if ctx.Err() != nil {
				err = fmt.Errorf("it took more than %.0f hours", buildTime.Hours())
			}
			slog.Warn("make a version", "account", account, "version", id, "error", err)
			s.progress(w, func(b *protocol.Build) { b.State, b.Error = protocol.BuildFailed, err.Error() })
		}
	}()
	return true, nil
}

// release is what a version is built on: the images of a release and the name for its Host.
type release struct {
	Version
	name string
}

// releaseFor is the release of the installation, or a newer one that the account has fetched.
func (s *Service) releaseFor(account, id string) (release, error) {
	if id == "" || id == Factory {
		return release{Version{ID: Factory}, factoryRepository + roleHost + ":" + s.at.project}, nil
	}
	if a := s.store.Read().Accounts[account]; a != nil {
		if version, known := a.version(id); known && version.Release {
			return release{version, versionRepository + roleHost + ":" + account + "-" + id}, nil
		}
	}
	return release{}, errUnknown
}

func (s *Service) roomToBuild() error {
	free, err := freeSpace(s.at.folder)
	if err != nil {
		return err
	}
	if need := uint64(4 << 30); free < need {
		return fmt.Errorf("the disk has too little room to build Kami: %d MB more are needed", (need-free)>>20+1)
	}
	return nil
}

// StopBuild ends the work on a version of an account and waits until nothing is left of it.
func (s *Service) StopBuild(account string) {
	s.building.Lock()
	w := s.shop
	s.building.Unlock()
	if w != nil && w.account == account {
		w.stop()
		<-w.ended
	}
}

func (s *Service) progress(w *workshop, change func(*protocol.Build)) {
	s.building.Lock()
	defer s.building.Unlock()
	change(&w.build)
}

func (s *Service) buildOf(account string) *protocol.Build {
	s.building.Lock()
	defer s.building.Unlock()
	if s.shop == nil || s.shop.account != account {
		return nil
	}
	build := s.shop.build
	build.Failures = slices.Clone(build.Failures)
	return &build
}

// checked is what scripts/check-change.py reports.
type checked struct {
	Controller bool               `json:"controller"`
	Interface  bool               `json:"interface"`
	Phone      bool               `json:"phone"`
	WholeHost  bool               `json:"wholeHost"`
	Failed     []protocol.Failure `json:"failed"`
}

func (s *Service) make(ctx context.Context, w *workshop, title string, anyway bool, on release, source string) error {
	if err := s.roomToBuild(); err != nil {
		return err
	}
	found, err := s.checkOnce(ctx, on.name, source)
	if err != nil {
		return fmt.Errorf("the checks could not run: %w", err)
	}
	s.progress(w, func(b *protocol.Build) {
		b.Failures, b.Controller = found.Failed, found.Controller || on.ID != Factory
		b.State = protocol.BuildBuilding
		if len(found.Failed) > 0 && !anyway {
			b.State = protocol.BuildFound
		}
	})
	if len(found.Failed) > 0 && !anyway {
		return nil
	}
	version := Version{ID: w.build.Version, Title: title, Host: versionRepository + roleHost + ":" + w.account + "-" + w.build.Version}
	arguments := []string{"-f", "build/Dockerfile.host", "-t", version.Host}
	if found.WholeHost {
		arguments = append(arguments, s.computer(ctx, on.ID != Factory)...)
	} else {
		arguments = append(arguments, "--target", "changed", "--build-arg", "RELEASE="+on.name)
	}
	if err := buildImage(ctx, source, append(arguments, "-")...); err != nil {
		return fmt.Errorf("Kami could not be built: %w", err)
	}
	if on.ID != Factory {
		version.On, version.Controller = on.ID, on.Controller
	}
	if found.Controller {
		version.Controller = versionRepository + roleController + ":" + w.account + "-" + version.ID
		arguments := []string{"-f", "build/Dockerfile.controller", "-t", version.Controller}
		if found.Interface {
			arguments = append(arguments, "--build-arg", "CHANGED_INTERFACE="+version.ID)
		}
		if found.Phone {
			arguments = append(arguments, "--build-arg", "PHONE_PAGES=changed")
		}
		if err := buildImage(ctx, source, append(arguments, "-")...); err != nil {
			return fmt.Errorf("the part of Kami for web and sign-in could not be built: %w", err)
		}
	}
	s.progress(w, func(b *protocol.Build) { b.State = protocol.BuildTrying })
	oneWay, err := s.try(ctx, w.account, version)
	if err != nil {
		return fmt.Errorf("the changed Kami does not work: %w", err)
	}
	if err := errors.Join(s.Add(ctx, w.account, version), s.forget(ctx, w.account)); err != nil {
		return err
	}
	s.progress(w, func(b *protocol.Build) { b.State, b.OneWay = protocol.BuildReady, oneWay })
	return nil
}

// computer names the published system below the Host, if it is to be had. Without it, the
// build makes one, which takes longer.
func (s *Service) computer(ctx context.Context, newer bool) []string {
	repository, tag := splitImage(s.hostImage)
	if !strings.HasSuffix(repository, "/kami-host") {
		return nil
	}
	name := strings.TrimSuffix(repository, "host") + "computer:" + tag
	if _, err := s.at.engine.image(ctx, name); err != nil || newer {
		if out, err := exec.CommandContext(ctx, "docker", "pull", "--quiet", name).CombinedOutput(); err != nil {
			slog.Info("no published system to build on", "image", name, "error", strings.TrimSpace(string(out)))
			return nil
		}
	}
	return []string{"--build-arg", "COMPUTER=" + name}
}

// buildImage builds an image from an archive.
func buildImage(ctx context.Context, archive string, arguments ...string) error {
	file, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer file.Close()
	command := exec.CommandContext(ctx, "docker", append([]string{"buildx", "build", "--progress=plain", "--load", "--provenance=false"}, arguments...)...)
	command.Stdin, command.WaitDelay = file, 10*time.Second
	out := &tail{}
	command.Stdout, command.Stderr = out, out
	if err := command.Run(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("%w: %s", err, out)
	}
	return nil
}

// tail keeps the end of what a program says.
type tail struct{ data []byte }

func (t *tail) Write(data []byte) (int, error) {
	t.data = append(t.data, data...)
	if extra := len(t.data) - 4096; extra > 0 {
		t.data = append(t.data[:0], t.data[extra:]...)
	}
	return len(data), nil
}

func (t *tail) String() string { return strings.TrimSpace(strings.ToValidUTF8(string(t.data), "")) }

// Source writes the source of the release as a tar archive.
func (s *Service) Source(ctx context.Context, account, id string, out io.Writer) error {
	from, err := s.releaseFor(account, id)
	if err != nil {
		return err
	}
	return s.fromRelease(ctx, from.name, sourceFolder, func(archive io.Reader) error { return moved(archive, "", out) })
}

// fromRelease reads from the image of the release's Host, in a container that never starts.
func (s *Service) fromRelease(ctx context.Context, image, path string, read func(io.Reader) error) error {
	name := s.at.project + "-keeper-release"
	if err := s.at.engine.remove(ctx, name); err != nil {
		return err
	}
	body := object{"Image": image, "Labels": object{"io.kami.component": "keeper-helper"}, "HostConfig": object{"NetworkMode": "none"}}
	if err := s.at.engine.call(ctx, http.MethodPost, "/containers/create", map[string][]string{"name": {name}}, body, nil); err != nil {
		return err
	}
	defer s.discard(ctx, name)
	archive, err := s.at.engine.get(ctx, name, path)
	if errors.Is(err, errMissing) {
		return errors.New("this release of Kami came without its source; update Kami first")
	}
	if err != nil {
		return err
	}
	defer archive.Close()
	return read(archive)
}

func (s *Service) discard(ctx context.Context, names ...string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	for _, name := range names {
		if err := s.at.engine.remove(ctx, name); err != nil {
			slog.Warn("remove a container", "name", name, "error", err)
		}
	}
}

// moved writes an archive again without its first folder, and with another one if folder is
// not empty.
func moved(from io.Reader, folder string, to io.Writer) error {
	return again(from, folder, to, func(name string) string {
		_, name, _ = strings.Cut(strings.TrimPrefix(name, "./"), "/")
		return name
	})
}

// within writes an archive again with everything in a folder.
func within(from io.Reader, folder string, to io.Writer) error {
	return again(from, folder, to, func(name string) string { return strings.TrimPrefix(name, "./") })
}

const checkUser = 1000 // of build/Dockerfile.check, who has to change these files

func again(from io.Reader, folder string, to io.Writer, rename func(string) string) error {
	reader, writer := tar.NewReader(from), tar.NewWriter(to)
	if folder != "" {
		if err := writer.WriteHeader(&tar.Header{Typeflag: tar.TypeDir, Name: folder, Mode: 0o755, Uid: checkUser, Gid: checkUser}); err != nil {
			return err
		}
	}
	for {
		entry, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return writer.Close()
		}
		if err != nil {
			return err
		}
		name := rename(entry.Name)
		if name == "" || entry.Typeflag == tar.TypeXGlobalHeader { // which has the commit, from Git
			continue
		}
		if !filepath.IsLocal(filepath.Clean(name)) {
			return fmt.Errorf("%q leads outside", entry.Name)
		}
		entry.Name, entry.Uid, entry.Gid, entry.Uname, entry.Gname = folder+name, checkUser, checkUser, "", ""
		if err := writer.WriteHeader(entry); err != nil {
			return err
		}
		if _, err := io.Copy(writer, reader); err != nil {
			return err
		}
	}
}

// streamed gives what a function writes as something to read.
func streamed(write func(io.Writer) error) io.ReadCloser {
	reader, writer := io.Pipe()
	go func() { _ = writer.CloseWithError(write(writer)) }()
	return reader
}

// lastCheck keeps what the checks found, because a version that is built although some fail
// comes a second time.
type lastCheck struct {
	sum   [sha256.Size]byte
	found checked
}

func (s *Service) checkOnce(ctx context.Context, release, source string) (checked, error) {
	file, err := os.Open(source)
	if err != nil {
		return checked{}, err
	}
	defer file.Close()
	hash := sha256.New()
	_, _ = io.WriteString(hash, release+"\n")
	if _, err := io.Copy(hash, file); err != nil {
		return checked{}, err
	}
	sum := [sha256.Size]byte(hash.Sum(nil))
	if s.checks != nil && s.checks.sum == sum { // Only one version is made at a time.
		return s.checks.found, nil
	}
	found, err := s.check(ctx, release, source)
	if err == nil {
		s.checks = &lastCheck{sum, found}
	}
	return found, err
}

// check runs the project's checks on the change, in a container that has the network but
// neither Docker nor anything of the owner's.
func (s *Service) check(ctx context.Context, release, source string) (checked, error) {
	var none checked
	recipe := &bytes.Buffer{}
	if err := s.fromRelease(ctx, release, sourceFolder+"/build/Dockerfile.check", func(archive io.Reader) error {
		reader := tar.NewReader(archive)
		if _, err := reader.Next(); err != nil {
			return err
		}
		_, err := io.Copy(recipe, reader)
		return err
	}); err != nil {
		return none, err
	}
	folder := filepath.Dir(source)
	path := filepath.Join(folder, "check")
	if err := os.WriteFile(path, recipe.Bytes(), 0o600); err != nil {
		return none, err
	}
	image := checkName + ":" + s.at.project
	if err := buildImage(ctx, path, "-t", image, "-"); err != nil {
		return none, fmt.Errorf("the place for the checks: %w", err)
	}
	name, engine := s.at.project+"-keeper-check", s.at.engine
	if err := engine.remove(ctx, name); err != nil {
		return none, err
	}
	body := object{"Image": image, "Cmd": []string{"python3", "source/scripts/check-change.py", "source", "changed", "result.json"}, "WorkingDir": checkFolder,
		"Labels": object{"io.kami.component": "keeper-helper"},
		"HostConfig": object{"Init": true, "CpuShares": 256, "Mounts": []object{ // Kami itself goes first.
			{"Type": "volume", "Source": s.at.project + "-keeper-go", "Target": "/go"},
			{"Type": "volume", "Source": s.at.project + "-keeper-cache", "Target": "/home/kami/.cache"},
		}}}
	if err := engine.call(ctx, http.MethodPost, "/containers/create", map[string][]string{"name": {name}}, body, nil); err != nil {
		return none, err
	}
	defer s.discard(ctx, name)
	if err := s.fromRelease(ctx, release, sourceFolder, func(archive io.Reader) error {
		source := streamed(func(out io.Writer) error { return moved(archive, "source/", out) })
		defer source.Close()
		return engine.put(ctx, name, checkFolder, source)
	}); err != nil {
		return none, err
	}
	file, err := os.Open(source)
	if err != nil {
		return none, err
	}
	defer file.Close()
	changed := streamed(func(out io.Writer) error { return within(file, "changed/", out) })
	defer changed.Close()
	if err := engine.put(ctx, name, checkFolder, changed); err != nil {
		return none, err
	}
	if err := engine.call(ctx, http.MethodPost, "/containers/"+name+"/start", nil, nil, nil); err != nil {
		return none, err
	}
	var ended struct{ StatusCode int }
	if err := engine.call(ctx, http.MethodPost, "/containers/"+name+"/wait", nil, nil, &ended); err != nil {
		return none, err
	}
	if ended.StatusCode != 0 {
		out, _ := engine.raw(ctx, http.MethodGet, "/containers/"+name+"/logs", map[string][]string{"stdout": {"1"}, "stderr": {"1"}, "tail": {"40"}}, nil)
		text := &tail{}
		if out != nil {
			_, _ = io.Copy(text, out)
			_ = out.Close()
		}
		return none, fmt.Errorf("they ended with %d: %s", ended.StatusCode, text)
	}
	result, err := engine.get(ctx, name, checkFolder+"/result.json")
	if err != nil {
		return none, err
	}
	defer result.Close()
	reader := tar.NewReader(result)
	if _, err := reader.Next(); err != nil {
		return none, err
	}
	var found checked
	err = json.NewDecoder(reader).Decode(&found)
	return found, err
}
