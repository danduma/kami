package keeper

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/keeper/protocol"
)

const (
	programLabel  = "io.kami.program" // on all that belongs to a program: project/account/ID
	programRecord = "kami-program.json"
	firstPort     = 8090 // where programs are published, unless the port is taken
	lastPort      = 8189
	// spareMemory stays free beside programs.
	spareMemory = int64(512 << 20)
)

// programWait is how long a part may take to be ready. The first start fills a database.
var programWait = 10 * time.Minute

// Points separate the names, because neither an account nor an ID can have one.
func (i *installation) programPrefix(account, id string) string {
	return i.project + "-program." + account + "." + id
}

func (i *installation) programLabels(account, id string) object {
	return object{programLabel: i.project + "/" + account + "/" + id}
}

// The parts reach each other in one network. The Host is only in the other one, with the part
// that is opened, so that no name of a part can stand for something that the Host asks.
func (i *installation) inner(account, id string) string { return i.programPrefix(account, id) }
func (i *installation) outer(account, id string) string {
	return i.programPrefix(account, id) + ".door"
}

func programHost(id string) string { return "program-" + id }

func programAddress(p protocol.Program) string {
	return "http://" + net.JoinHostPort(programHost(p.ID), strconv.Itoa(p.Door.Port))
}

// memory is what Docker has, and what is used or promised, without one program.
func (i *installation) memory(ctx context.Context, without string) (has, used int64, err error) {
	var info struct{ MemTotal int64 }
	if err := i.engine.call(ctx, http.MethodGet, "/info", nil, nil, &info); err != nil {
		return 0, 0, err
	}
	var rows []struct {
		ID     string `json:"Id"`
		Labels map[string]string
	}
	if err := i.engine.call(ctx, http.MethodGet, "/containers/json", nil, nil, &rows); err != nil {
		return 0, 0, err
	}
	for _, row := range rows {
		if without != "" && row.Labels[programLabel] == without {
			continue
		}
		var stats struct {
			Memory struct{ Usage, Limit int64 } `json:"memory_stats"`
		}
		if err := i.engine.call(ctx, http.MethodGet, "/containers/"+row.ID+"/stats", url.Values{"stream": {"0"}, "one-shot": {"1"}}, nil, &stats); err != nil {
			if errors.Is(err, errMissing) {
				continue
			}
			return 0, 0, err
		}
		if row.Labels[programLabel] != "" {
			used += stats.Memory.Limit
		} else {
			used += stats.Memory.Usage
		}
	}
	return info.MemTotal, used, nil
}

// fits says what a program lacks here.
func (i *installation) fits(ctx context.Context, account string, p protocol.Program) error {
	free, err := freeSpace(i.folder)
	if err != nil {
		return err
	}
	has, used, err := i.memory(ctx, i.project+"/"+account+"/"+p.ID)
	if err != nil {
		return err
	}
	lack := TooSmall{}
	if need := p.Disk + least; free < need {
		lack.Disk = need - free
	}
	if need := p.Memory + spareMemory; has-used < need {
		lack.Memory = uint64(need - (has - used))
	}
	if lack != (TooSmall{}) {
		return lack
	}
	return nil
}

func (i *installation) fetchProgram(ctx context.Context, p protocol.Program) error {
	for _, part := range p.Parts {
		if _, err := i.engine.image(ctx, part.Image); err == nil {
			continue // Its name says that it is the same.
		}
		if out, err := exec.CommandContext(ctx, "docker", "pull", "--quiet", part.Image).CombinedOutput(); err != nil {
			return fmt.Errorf("fetch %s: %w: %s", part.Name, err, strings.TrimSpace(string(out)))
		}
	}
	return nil
}

// published is the address that Compose gave the Controller, for which the owner decided who
// reaches Kami.
func (i *installation) publishedAt(ctx context.Context) string {
	id, err := i.service(ctx, roleController)
	if err != nil {
		return "127.0.0.1"
	}
	controller, err := i.engine.container(ctx, id)
	if err != nil {
		return "127.0.0.1"
	}
	host, _ := controller["HostConfig"].(object)
	ports, _ := host["PortBindings"].(object)
	for _, one := range list(ports["8080/tcp"]) {
		binding, _ := one.(object)
		address, _ := binding["HostIp"].(string)
		return address
	}
	return "127.0.0.1"
}

func (i *installation) onlyHere(ctx context.Context) bool {
	at := net.ParseIP(i.publishedAt(ctx))
	return at != nil && at.IsLoopback()
}

// container of a part, which is made and not started.
func (i *installation) makePart(ctx context.Context, account string, p protocol.Program, part protocol.Part, address string, port int) error {
	name := i.programPrefix(account, p.ID) + "." + part.Name
	fill := func(text string) string { return strings.ReplaceAll(text, protocol.PortHere, strconv.Itoa(port)) }
	var env []string
	for _, key := range slices.Sorted(maps.Keys(part.Env)) {
		env = append(env, key+"="+fill(part.Env[key]))
	}
	var mounts []object
	for _, volume := range slices.Sorted(maps.Keys(part.Volumes)) {
		mounts = append(mounts, object{"Type": "volume", "Source": i.programPrefix(account, p.ID) + "." + volume, "Target": part.Volumes[volume]})
	}
	networks := object{i.inner(account, p.ID): object{"Aliases": []string{part.Name}}}
	body := object{
		"Image": part.Image, "Env": env, "Labels": i.programLabels(account, p.ID), "Hostname": part.Name,
		"HostConfig": object{
			"Mounts": mounts, "NetworkMode": i.inner(account, p.ID), "Init": true,
			"RestartPolicy": object{"Name": "unless-stopped"},
			"Memory":        part.Memory, "MemorySwap": 2 * part.Memory, "PidsLimit": 1024,
			"CapDrop": []string{"ALL"}, "CapAdd": []string{"CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "NET_BIND_SERVICE", "SETGID", "SETUID"},
			"SecurityOpt": []string{"no-new-privileges:true"},
			"LogConfig":   object{"Type": "json-file", "Config": object{"max-size": "10m", "max-file": "2"}},
		},
		"NetworkingConfig": object{"EndpointsConfig": networks},
	}
	if len(part.Command) > 0 {
		body["Cmd"] = part.Command
	}
	if part.Name == p.Door.Part {
		inside := strconv.Itoa(p.Door.Port) + "/tcp"
		body["ExposedPorts"] = object{inside: object{}}
		body["HostConfig"].(object)["PortBindings"] = object{inside: []object{{"HostIp": address, "HostPort": strconv.Itoa(port)}}}
		networks[i.outer(account, p.ID)] = object{"Aliases": []string{programHost(p.ID)}}
	}
	if err := i.removePart(ctx, name); err != nil {
		return err
	}
	if err := i.engine.call(ctx, http.MethodPost, "/containers/create", url.Values{"name": {name}}, body, nil); err != nil {
		return err
	}
	if len(part.Files) == 0 {
		return nil
	}
	reader, writer := io.Pipe()
	go func() {
		out := tar.NewWriter(writer)
		var err error
		for _, at := range slices.Sorted(maps.Keys(part.Files)) {
			text := fill(part.Files[at])
			if err == nil {
				err = out.WriteHeader(&tar.Header{Name: strings.TrimPrefix(at, "/"), Mode: 0o644, Size: int64(len(text)), Typeflag: tar.TypeReg})
			}
			if err == nil {
				_, err = io.WriteString(out, text)
			}
		}
		writer.CloseWithError(errors.Join(err, out.Close()))
	}()
	defer reader.Close()
	return i.engine.put(ctx, name, "/", reader)
}

// removePart also removes the volumes without a name, which hold nothing that has to stay.
func (i *installation) removePart(ctx context.Context, name string) error {
	err := i.engine.call(ctx, http.MethodDelete, "/containers/"+url.PathEscape(name), url.Values{"force": {"1"}, "v": {"1"}}, nil, nil)
	if errors.Is(err, errMissing) {
		return nil
	}
	return err
}

// layProgram makes the networks and volumes that are not there yet.
func (i *installation) layProgram(ctx context.Context, account string, p protocol.Program) error {
	for name, inside := range map[string]bool{i.inner(account, p.ID): false, i.outer(account, p.ID): true} {
		err := i.engine.call(ctx, http.MethodGet, "/networks/"+url.PathEscape(name), nil, nil, nil)
		if errors.Is(err, errMissing) {
			err = i.engine.call(ctx, http.MethodPost, "/networks/create", nil, object{"Name": name, "Internal": inside, "Labels": i.programLabels(account, p.ID)}, nil)
		}
		if err != nil {
			return err
		}
	}
	for volume := range volumesOf(p) { // Docker answers with the one that is there.
		if err := i.engine.call(ctx, http.MethodPost, "/volumes/create", nil, object{"Name": i.programPrefix(account, p.ID) + "." + volume, "Labels": i.programLabels(account, p.ID)}, nil); err != nil {
			return err
		}
	}
	return nil
}

// volumesOf gives the first part that has each volume.
func volumesOf(p protocol.Program) map[string]protocol.Part {
	out := map[string]protocol.Part{}
	for _, part := range p.Parts {
		for volume := range part.Volumes {
			if _, there := out[volume]; !there {
				out[volume] = part
			}
		}
	}
	return out
}

// startProgram makes the containers again and waits until the program answers. It gives the port
// at which it is published: the wanted one, unless that is 0 or taken.
func (i *installation) startProgram(ctx context.Context, account string, p protocol.Program, port int) (int, error) {
	if err := i.stopProgram(ctx, account, p.ID); err != nil {
		return 0, err
	}
	if err := i.layProgram(ctx, account, p); err != nil {
		return 0, err
	}
	address := i.publishedAt(ctx)
	tries, taken := []int{port}, map[int]bool{}
	if port == 0 {
		tries = nil
	}
	taken, err := i.takenPorts(ctx)
	if err != nil {
		return 0, err
	}
	for next := firstPort; next <= lastPort; next++ {
		if !taken[next] && next != port {
			tries = append(tries, next)
		}
	}
	err = errors.New("no port is free for it")
	for _, port := range tries {
		if err = i.startAt(ctx, account, p, address, port); err == nil || !portTaken(err) {
			return port, err
		}
	}
	return 0, err
}

func portTaken(err error) bool {
	text := err.Error()
	return strings.Contains(text, "port is already allocated") || strings.Contains(text, "address already in use") || strings.Contains(text, "ports are not available")
}

func (i *installation) takenPorts(ctx context.Context) (map[int]bool, error) {
	var rows []struct{ Ports []struct{ PublicPort int } }
	out := map[int]bool{}
	err := i.engine.call(ctx, http.MethodGet, "/containers/json", nil, nil, &rows)
	for _, row := range rows {
		for _, port := range row.Ports {
			out[port.PublicPort] = true
		}
	}
	return out, err
}

func (i *installation) startAt(ctx context.Context, account string, p protocol.Program, address string, port int) error {
	for _, part := range p.Parts {
		name := i.programPrefix(account, p.ID) + "." + part.Name
		if err := i.makePart(ctx, account, p, part, address, port); err != nil {
			return fmt.Errorf("%s: %w", part.Name, err)
		}
		if err := i.engine.call(ctx, http.MethodPost, "/containers/"+name+"/start", nil, nil, nil); err != nil {
			return fmt.Errorf("%s: %w", part.Name, err)
		}
		if len(part.Ready) == 0 {
			continue
		}
		if err := i.until(ctx, account, p, func(ctx context.Context) error {
			_, err := i.engine.inside(ctx, name, part.Ready...)
			return err
		}); err != nil {
			return fmt.Errorf("%s: %w", part.Name, err)
		}
	}
	// This service is in none of its networks, so somebody else asks.
	return i.until(ctx, account, p, func(ctx context.Context) error {
		return outcome(i.engine.aside(ctx, i.programPrefix(account, p.ID)+".question", i.image, i.outer(account, p.ID), nil, "/usr/local/bin/keeper", "reach", "--name", programAddress(p)+p.Door.Path))
	})
}

// until asks again and again, and ends early if a part ends several times.
func (i *installation) until(ctx context.Context, account string, p protocol.Program, ask func(context.Context) error) error {
	ctx, cancel := context.WithTimeout(ctx, programWait)
	defer cancel()
	for {
		err := ask(ctx)
		if err == nil {
			return nil
		}
		for _, part := range p.Parts {
			container, seen := i.engine.container(ctx, i.programPrefix(account, p.ID)+"."+part.Name)
			if again, _ := container["RestartCount"].(float64); seen == nil && again >= 5 {
				last := i.programLog(ctx, account, p)[part.Name]
				return fmt.Errorf("its part %s ends again and again: %s", part.Name, last[max(0, len(last)-600):])
			}
		}
		select {
		case <-ctx.Done():
			return errors.Join(errors.New("it did not become ready in time"), err)
		case <-time.After(time.Second):
		}
	}
}

// reach is what the question container does.
func reach(ctx context.Context, address string) error {
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	for try := 0; ; try++ {
		answer, err := client.Do(request)
		if err == nil {
			_ = answer.Body.Close()
			if answer.StatusCode < 500 {
				return nil
			}
			err = fmt.Errorf("it answers with %d", answer.StatusCode)
		}
		if try == 9 {
			return err
		}
		select {
		case <-ctx.Done():
			return err
		case <-time.After(time.Second):
		}
	}
}

func (i *installation) partsThere(ctx context.Context, account, id string) ([]string, error) {
	return i.engine.find(ctx, programLabel+"="+i.project+"/"+account+"/"+id)
}

// stopProgram gives its databases time to write everything.
func (i *installation) stopProgram(ctx context.Context, account, id string) error {
	names, err := i.partsThere(ctx, account, id)
	if err != nil {
		return err
	}
	done := make(chan error, len(names))
	for _, name := range names {
		go func() { done <- i.engine.stop(ctx, name, 60*time.Second) }()
	}
	var problems []error
	for range names {
		problems = append(problems, <-done)
	}
	return errors.Join(problems...)
}

// clearProgram removes the containers and the data.
func (i *installation) clearProgram(ctx context.Context, account, id string) error {
	names, err := i.partsThere(ctx, account, id)
	if err != nil {
		return err
	}
	for _, name := range names {
		if err := i.removePart(ctx, name); err != nil {
			return err
		}
	}
	filters, err := json.Marshal(map[string][]string{"label": {programLabel + "=" + i.project + "/" + account + "/" + id}})
	if err != nil {
		return err
	}
	var found struct{ Volumes []struct{ Name string } }
	if err := i.engine.call(ctx, http.MethodGet, "/volumes", url.Values{"filters": {string(filters)}}, nil, &found); err != nil {
		return err
	}
	for _, volume := range found.Volumes {
		if err := i.engine.removeVolume(ctx, volume.Name); err != nil {
			return err
		}
	}
	return nil
}

// dropProgram removes all of it. The Host leaves its network first.
func (i *installation) dropProgram(ctx context.Context, account, id string) error {
	if err := i.clearProgram(ctx, account, id); err != nil {
		return err
	}
	for _, name := range []string{i.outer(account, id), i.inner(account, id)} {
		var network struct{ Containers map[string]any }
		err := i.engine.call(ctx, http.MethodGet, "/networks/"+url.PathEscape(name), nil, nil, &network)
		if errors.Is(err, errMissing) {
			continue
		}
		for container := range network.Containers {
			err = errors.Join(err, i.engine.call(ctx, http.MethodPost, "/networks/"+url.PathEscape(name)+"/disconnect", nil, object{"Container": container, "Force": true}, nil))
		}
		if err == nil {
			err = i.engine.call(ctx, http.MethodDelete, "/networks/"+url.PathEscape(name), nil, nil, nil)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// tidyProgram drops the images of a version that nothing uses any more.
func (i *installation) tidyProgram(ctx context.Context, old, now protocol.Program) error {
	for _, part := range old.Parts {
		if !slices.ContainsFunc(now.Parts, func(p protocol.Part) bool { return p.Image == part.Image }) {
			// Docker keeps one that something else uses, and says so.
			_ = i.engine.call(ctx, http.MethodDelete, "/images/"+part.Image, nil, nil, nil)
		}
	}
	return nil
}

// join puts the Host into the network where a program is opened.
func (i *installation) join(ctx context.Context, account, id, host string) error {
	container, err := i.engine.container(ctx, host)
	if err != nil {
		return err
	}
	settings, _ := container["NetworkSettings"].(object)
	networks, _ := settings["Networks"].(object)
	name := i.outer(account, id)
	if networks[name] != nil {
		return nil
	}
	return i.engine.call(ctx, http.MethodPost, "/networks/"+url.PathEscape(name)+"/connect", nil, object{"Container": host}, nil)
}

// programRuns says whether all parts run.
func (i *installation) programRuns(ctx context.Context, account string, p protocol.Program) bool {
	for _, part := range p.Parts {
		container, err := i.engine.container(ctx, i.programPrefix(account, p.ID)+"."+part.Name)
		state, _ := container["State"].(object)
		if err != nil || state["Running"] != true || state["Restarting"] == true {
			return false
		}
	}
	return true
}

// programLog is the end of what each part wrote.
func (i *installation) programLog(ctx context.Context, account string, p protocol.Program) map[string]string {
	out := map[string]string{}
	for _, part := range p.Parts {
		answer, err := i.engine.raw(ctx, http.MethodGet, "/containers/"+i.programPrefix(account, p.ID)+"."+part.Name+"/logs", url.Values{"stdout": {"1"}, "stderr": {"1"}, "tail": {"300"}}, nil)
		if err != nil {
			out[part.Name] = err.Error()
			continue
		}
		var text strings.Builder
		frame := make([]byte, 8) // Docker says before each piece where it was written and how long it is.
		for text.Len() < 256<<10 {
			if _, err := io.ReadFull(answer, frame); err != nil {
				break
			}
			if _, err := io.CopyN(&text, answer, int64(binary.BigEndian.Uint32(frame[4:]))); err != nil {
				break
			}
		}
		_ = answer.Close()
		out[part.Name] = strings.TrimSpace(text.String())
	}
	return out
}

// record begins each copy, so that it is not put into another program or version.
type record struct {
	ID      string            `json:"id"`
	Version string            `json:"version"`
	Images  map[string]string `json:"images"`
}

func recordOf(p protocol.Program) record {
	out := record{ID: p.ID, Version: p.Version, Images: map[string]string{}}
	for _, part := range p.Parts {
		out.Images[part.Name] = part.Image
	}
	return out
}

// saveProgram stops a program and packs its volumes into one file, which appears when it is whole.
func (i *installation) saveProgram(ctx context.Context, account string, p protocol.Program, to string) error {
	if err := i.stopProgram(ctx, account, p.ID); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	file, err := os.OpenFile(to+".making", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer os.Remove(to + ".making")
	defer file.Close()
	if err := withRoom(ctx, i.folder, func(ctx context.Context) error {
		packed := gzip.NewWriter(file)
		out := tar.NewWriter(packed)
		about, err := json.Marshal(recordOf(p))
		if err != nil {
			return err
		}
		if err := out.WriteHeader(&tar.Header{Name: programRecord, Mode: 0o600, Size: int64(len(about)), Typeflag: tar.TypeReg}); err != nil {
			return err
		}
		if _, err := out.Write(about); err != nil {
			return err
		}
		volumes := volumesOf(p)
		for _, volume := range slices.Sorted(maps.Keys(volumes)) {
			part := volumes[volume]
			at := part.Volumes[volume]
			from, err := i.engine.get(ctx, i.programPrefix(account, p.ID)+"."+part.Name, at)
			if err != nil {
				return err
			}
			err = moveTree(tar.NewReader(from), out, path.Base(at), volume)
			_ = from.Close()
			if err != nil {
				return fmt.Errorf("copy %s: %w", volume, err)
			}
		}
		return errors.Join(out.Close(), packed.Close())
	}); err != nil {
		return err
	}
	if err := errors.Join(file.Sync(), file.Close()); err != nil {
		return err
	}
	return os.Rename(to+".making", to)
}

// moveTree copies the entries below one folder of an archive to another.
func moveTree(from *tar.Reader, to *tar.Writer, was, is string) error {
	for {
		entry, err := from.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := moveEntry(entry, was, is); err != nil {
			return err
		}
		if err := to.WriteHeader(entry); err != nil {
			return err
		}
		if _, err := io.Copy(to, from); err != nil {
			return err
		}
	}
}

func moveEntry(entry *tar.Header, was, is string) error {
	names := []*string{&entry.Name}
	if entry.Typeflag == tar.TypeLink {
		names = append(names, &entry.Linkname)
	}
	for _, name := range names {
		inside, ok := strings.CutPrefix(path.Clean(*name), was)
		if !ok || inside != "" && inside[0] != '/' {
			return fmt.Errorf("%q is not where it should be", *name)
		}
		*name = path.Join(is, inside)
	}
	if entry.Typeflag == tar.TypeDir {
		entry.Name += "/"
	}
	entry.Format = tar.FormatUnknown // A longer name can need another one.
	return nil
}

// checkCopy keeps a copy that comes in, if it is whole and of this program.
func (i *installation) checkCopy(ctx context.Context, from io.Reader, to string, p protocol.Program) error {
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	file, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	if err := withRoom(ctx, i.folder, func(context.Context) error { _, err := io.Copy(file, from); return err }); err != nil {
		return err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	return readCopy(file, p, func(string, *tar.Header, io.Reader) error { return nil })
}

// readCopy goes through a copy and wants to know each entry's volume.
func readCopy(from io.Reader, p protocol.Program, each func(volume string, entry *tar.Header, content io.Reader) error) error {
	packed, err := gzip.NewReader(from)
	if err != nil {
		return fmt.Errorf("this is no copy of a program: %w", err)
	}
	in := tar.NewReader(packed)
	first, err := in.Next()
	if err != nil || first.Name != programRecord {
		return errors.Join(errors.New("this is no copy of a program"), err)
	}
	var about record
	if err := json.NewDecoder(io.LimitReader(in, 1<<20)).Decode(&about); err != nil {
		return err
	}
	if about.ID != p.ID {
		return fmt.Errorf("this is a copy of %s, not of %s", about.ID, p.ID)
	}
	if !maps.Equal(about.Images, recordOf(p).Images) {
		return fmt.Errorf("this copy was made with version %s, and %s runs now", about.Version, p.Version)
	}
	volumes := volumesOf(p)
	for {
		entry, err := in.Next()
		if errors.Is(err, io.EOF) {
			_, err = io.Copy(io.Discard, packed) // checks the sum of all
			return err
		}
		if err != nil {
			return err
		}
		volume, _, _ := strings.Cut(entry.Name, "/")
		if _, known := volumes[volume]; !known {
			return fmt.Errorf("the copy has something for %q, which the program does not have", volume)
		}
		if err := each(volume, entry, in); err != nil {
			return err
		}
	}
}

// loadProgram puts a copy in the place of the data and starts the program.
func (i *installation) loadProgram(ctx context.Context, account string, p protocol.Program, port int, from *os.File) error {
	if _, err := from.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if err := i.clearProgram(ctx, account, p.ID); err != nil {
		return err
	}
	if err := i.layProgram(ctx, account, p); err != nil {
		return err
	}
	volumes, address := volumesOf(p), i.publishedAt(ctx)
	for _, part := range p.Parts {
		if err := i.makePart(ctx, account, p, part, address, port); err != nil {
			return err
		}
	}
	var (
		now    string
		out    *tar.Writer
		pipe   *io.PipeWriter
		ended  chan error
		finish = func() error {
			if out == nil {
				return nil
			}
			err := out.Close()
			_ = pipe.CloseWithError(err)
			out = nil
			return errors.Join(err, <-ended)
		}
	)
	err := readCopy(from, p, func(volume string, entry *tar.Header, content io.Reader) error {
		if volume != now {
			if err := finish(); err != nil {
				return err
			}
			reader, writer := io.Pipe()
			now, out, pipe, ended = volume, tar.NewWriter(writer), writer, make(chan error, 1)
			part, end := volumes[volume], ended
			go func() {
				err := i.engine.put(ctx, i.programPrefix(account, p.ID)+"."+part.Name, part.Volumes[volume], reader)
				_ = reader.CloseWithError(errors.Join(errors.New("Docker takes no more"), err))
				end <- err
			}()
		}
		if err := moveEntry(entry, volume, "."); err != nil {
			return err
		}
		if err := out.WriteHeader(entry); err != nil {
			return err
		}
		_, err := io.Copy(out, content)
		return err
	})
	if err != nil {
		if out != nil {
			_ = pipe.CloseWithError(err)
			err = errors.Join(err, <-ended)
		}
		return err
	}
	if err := finish(); err != nil {
		return err
	}
	_, err = i.startProgram(ctx, account, p, port)
	return err
}

// leftovers of a crash in the folder of the copies.
func (i *installation) tidyCopies() error {
	return filepath.WalkDir(filepath.Join(i.folder, "programs"), func(at string, entry fs.DirEntry, err error) error {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err == nil && !entry.IsDir() && !strings.HasSuffix(at, ".tar.gz") {
			err = os.Remove(at)
		}
		return err
	})
}
