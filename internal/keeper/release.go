package keeper

import (
	"cmp"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/keeper/protocol"
)

// newsEvery is how often this service asks whether Kami has a newer release.
const newsEvery = 24 * time.Hour

// Newer is a release that the registry has and this installation does not.
type Newer struct {
	ID string `json:"id"`
	// Host and Controller name the images by their content, so what is tried is what is used.
	Host       string    `json:"host"`
	Controller string    `json:"controller"`
	Found      time.Time `json:"found"`
}

// published tells whether an image name leads to a registry that the installation chose. A
// name that somebody gave an image on this computer must never be looked up elsewhere.
func published(name string) bool {
	registry, _, found := strings.Cut(name, "/")
	return found && (strings.ContainsAny(registry, ".:") || registry == "localhost") && !strings.Contains(name, "@")
}

func (s *Service) published() bool { return published(s.hostImage) && published(s.at.controllerName) }

// newest is what a name in a registry leads to now, by its content.
func (s *Service) newest(ctx context.Context, name string) (string, error) {
	var found struct{ Descriptor struct{ Digest string } }
	if err := s.at.engine.call(ctx, http.MethodGet, "/distribution/"+name+"/json", nil, nil, &found); err != nil {
		return "", err
	}
	if found.Descriptor.Digest == "" {
		return "", errors.New("the registry did not say what " + name + " is")
	}
	repository, _ := splitImage(name)
	return repository + "@" + found.Descriptor.Digest, nil
}

// Look asks the registry for a newer release, without changing anything.
func (s *Service) Look(ctx context.Context) error {
	if !s.published() {
		return errors.New("this installation was not made from a published release, so nobody can say whether there is a newer one")
	}
	host, err := s.newest(ctx, s.hostImage)
	if err != nil {
		return fmt.Errorf("look for a newer Kami: %w", err)
	}
	controller, err := s.newest(ctx, s.at.controllerName)
	if err != nil {
		return fmt.Errorf("look for a newer Kami: %w", err)
	}
	state := s.store.Read()
	same := true
	for image, name := range map[string]string{state.Release.Host: host, state.Release.Controller: controller} {
		have, err := s.at.engine.image(ctx, image)
		if err != nil {
			return err
		}
		same = same && slices.Contains(list(have["RepoDigests"]), any(name))
	}
	return s.store.Change(func(state *State) error {
		state.Looked, state.Newer = s.now(), nil
		if !same {
			state.Newer = &Newer{ID: releaseID(host, controller), Host: host, Controller: controller, Found: s.now()}
		}
		return nil
	})
}

func releaseID(host, controller string) string {
	return fmt.Sprintf("release-%x", sha256.Sum256([]byte(host+" "+controller)))[:20]
}

// lookDaily does not hold up the watch, which has more to do than wait for a registry.
func (s *Service) lookDaily(ctx context.Context) {
	if !s.published() || s.now().Sub(s.store.Read().Looked) < newsEvery || s.now().Sub(s.looked) < time.Hour || !s.looking.TryLock() {
		return
	}
	s.looked = s.now()
	go func() {
		defer s.looking.Unlock()
		ctx, cancel := context.WithTimeout(ctx, time.Minute)
		defer cancel()
		if err := s.Look(ctx); err != nil && ctx.Err() == nil {
			slog.Info("no news about newer releases", "error", err)
		}
	}()
}

// Update begins to fetch a newer release and to try it. It becomes a version of the account,
// which the owner installs and keeps like any other.
func (s *Service) Update(account, id string) error {
	state := s.store.Read()
	a := state.Accounts[account]
	if a == nil {
		return errUnknown
	}
	if _, known := a.version(id); known {
		return nil
	}
	if state.Newer == nil || state.Newer.ID != id {
		return errors.New("there is no such release any more; look again")
	}
	if !state.shared(account) {
		return errors.New("an update changes the part of Kami that all accounts use; only the owner of the installation can make it")
	}
	newer := *state.Newer
	_, err := s.begin(account, id, protocol.BuildBuilding, func(ctx context.Context, w *workshop) error {
		return withRoom(ctx, s.at.folder, func(ctx context.Context) error { return s.fetch(ctx, w, newer) })
	})
	return err
}

func (s *Service) fetch(ctx context.Context, w *workshop, newer Newer) error {
	if err := s.at.roomBeside(ctx, w.account, fetching); err != nil {
		return err
	}
	version, revisions := Version{ID: newer.ID, Host: newer.Host, Controller: newer.Controller, Release: true}, []string{}
	for _, name := range []string{newer.Host, newer.Controller} {
		if out, err := exec.CommandContext(ctx, "docker", "pull", "--quiet", name).CombinedOutput(); err != nil {
			return fmt.Errorf("fetch the new version: %w: %s", err, strings.TrimSpace(string(out)))
		}
		image, err := s.at.engine.image(ctx, name)
		if err != nil {
			return err
		}
		labels := labelsOf(image)
		if needs, _ := strconv.Atoi(fmt.Sprint(labels[protocol.Label])); needs > mine() {
			return errors.New("the new version needs a newer recovery service; run ./install.sh --update in the folder that Kami is installed in")
		}
		revision, _ := labels["org.opencontainers.image.revision"].(string)
		revisions = append(revisions, revision)
		if name, _ := labels["org.opencontainers.image.version"].(string); name != "" {
			version.Title = "Kami " + strings.TrimPrefix(name, "v")
		}
	}
	if revisions[0] != revisions[1] {
		return errors.New("the new version is being published at this moment; try again in a few minutes")
	}
	s.progress(w, func(b *protocol.Build) { b.State, b.Controller = protocol.BuildTrying, true })
	oneWay, err := s.try(ctx, w.account, version)
	if err != nil {
		return fmt.Errorf("the new version does not work here: %w", err)
	}
	if err := errors.Join(s.Add(ctx, w.account, version), s.forget(ctx, w.account)); err != nil {
		return err
	}
	s.progress(w, func(b *protocol.Build) { b.State, b.OneWay = protocol.BuildReady, oneWay })
	return nil
}

func mine() int { number, _ := strconv.Atoi(protocol.Version); return number }

func labelsOf(image object) object {
	config, _ := image["Config"].(object)
	labels, _ := config["Labels"].(object)
	return labels
}

// base is the release that a version was built on, if that is not the installed one yet.
func (a *Account) base(id string) (Version, bool) {
	version, known := a.version(id)
	if known && version.On != "" {
		version, known = a.version(version.On)
	}
	return version, known && version.Release
}

// adopt makes the release of a version that was kept the one of the installation. The caller
// saves the state, and release does the rest, also after a crash.
func adopt(state *State, a *Account) {
	if release, newer := a.base(a.Kept); newer && release.Host != state.Release.Host {
		state.Adopt = release.Host
	}
}

// adopted gives the installation's name for the Host to the release that was kept. Compose and
// the Controller use it from then on, as if somebody had updated by hand.
func (s *Service) adopted(ctx context.Context) error {
	image := s.store.Read().Adopt
	if image == "" {
		return nil
	}
	repository, tag := splitImage(s.hostImage)
	return s.at.engine.tag(ctx, image, repository, tag)
}

// replaced keeps the release that an update took the place of as a version to go back to.
func (s *Service) replaced(ctx context.Context, state State) (string, error) {
	old := state.Release
	id := "release-" + short(old)
	for account, a := range state.Accounts {
		if _, known := a.version(id); known {
			continue
		}
		if err := errors.Join(s.at.engine.tag(ctx, old.Host, versionRepository+roleHost, account+"-"+id), s.at.engine.tag(ctx, old.Controller, versionRepository+roleController, account+"-"+id)); err != nil {
			return "", err
		}
	}
	return id, nil
}

// moved puts that release where the accounts still mean it with Factory.
func (state *State) moved(id string, old Version, now time.Time) {
	old.ID, old.Release, old.Made = id, true, now
	old.Copy, old.Before = "", ""
	for _, a := range state.Accounts {
		if _, known := a.version(id); !known {
			a.Versions = append([]Version{old}, a.Versions...)
		}
		if a.Earlier == Factory {
			a.Earlier = id
		}
		for index := range a.Versions {
			version := &a.Versions[index]
			if version.Before == Factory {
				version.Before = id
			}
			if version.On == "" { // What it left to the release was meant for the old one.
				version.Host, version.Controller = cmp.Or(version.Host, old.Host), cmp.Or(version.Controller, old.Controller)
			}
		}
	}
	state.Adopt, state.Newer = "", nil
}
