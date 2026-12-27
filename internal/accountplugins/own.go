package accountplugins

import (
	"bytes"
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/thirdparty/accounts"
)

// Plugins that the owner had made. Each is written in a project folder, which agents work
// in. Installing takes a copy of it that they cannot reach.

//go:embed template
var template embed.FS

const (
	maxFiles = 200
	maxBytes = 20 << 20
)

// ErrNone says that there is no such plugin of the owner.
var ErrNone = errors.New("there is no plugin of yours with this id")

// Plugin is a plugin of the owner.
type Plugin struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ProjectPath string `json:"projectPath"`
	// Version is that of the copy that runs. Without one it is not installed.
	Version string `json:"version,omitempty"`
	// Changed says that the project differs from the copy that runs.
	Changed bool `json:"changed,omitempty"`
	// CanUndo says that the version before is kept.
	CanUndo bool   `json:"canUndo,omitempty"`
	Problem string `json:"problem,omitempty"`
}

// Create makes a project with a small working plugin in it.
func (p *Plugins) Create(id, name string) (Plugin, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.free(id); err != nil {
		return Plugin{}, err
	}
	if name = strings.TrimSpace(name); name == "" || strings.ContainsAny(name, "\"\\\n\r") {
		return Plugin{}, errors.New("give the name of the service")
	}
	folder := filepath.Join(p.Projects, id)
	if _, err := os.Lstat(folder); err == nil {
		return Plugin{}, fmt.Errorf("there is already a project in %s; go on there", folder)
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return Plugin{}, err
	}
	files, err := fs.Sub(template, "template")
	if err != nil {
		return Plugin{}, err
	}
	err = fs.WalkDir(files, ".", func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := fs.ReadFile(files, file)
		if err != nil {
			return err
		}
		data = bytes.ReplaceAll(bytes.ReplaceAll(data, []byte("plugin-id"), []byte(id)), []byte("Plugin name"), []byte(name))
		return os.WriteFile(filepath.Join(folder, file), data, 0o644)
	})
	if err != nil {
		return Plugin{}, err
	}
	return p.look(id), nil
}

// free refuses the id of a service that Kami has already.
func (p *Plugins) free(id string) error {
	if !filepath.IsLocal(id) || id != filepath.Base(id) || strings.HasPrefix(id, ".") {
		return errors.New("the id has to be lower-case letters, digits and hyphens")
	}
	if service, found := accounts.Find(id); found && (service.Plugin == nil || p.shipped[id]) {
		return fmt.Errorf("Kami has %s already; take another id", service.Name)
	}
	return nil
}

func (p *Plugins) look(id string) Plugin {
	out := Plugin{ID: id, Name: id, ProjectPath: filepath.Join(p.Projects, id)}
	project, err := describe(out.ProjectPath, id)
	if err != nil {
		out.Problem = err.Error()
	} else {
		out.Name = project.Name
	}
	if installed, err := describe(p.own(id), id); err == nil {
		out.Name, out.Version = installed.Name, installed.Version
		now, e := digest(out.ProjectPath)
		runs, e2 := digest(p.own(id))
		out.Changed = e == nil && e2 == nil && now != runs
	}
	_, err = os.Stat(p.before(id))
	out.CanUndo = err == nil
	return out
}

// List names every plugin of the owner, installed or not.
func (p *Plugins) List() ([]Plugin, error) {
	ids := []string{}
	for _, parent := range []string{p.Projects, filepath.Join(p.Folder, "own")} {
		entries, err := os.ReadDir(parent)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		for _, entry := range entries {
			if entry.IsDir() && !strings.HasPrefix(entry.Name(), ".") && !slices.Contains(ids, entry.Name()) {
				ids = append(ids, entry.Name())
			}
		}
	}
	slices.Sort(ids)
	out := []Plugin{}
	for _, id := range ids {
		out = append(out, p.look(id))
	}
	return out, nil
}

func (p *Plugins) before(id string) string { return filepath.Join(p.Folder, "before", id) }

// Copy is a version of a plugin that is not in use yet. Its files are Kami's own.
type Copy struct {
	ID, Version, Digest string
	// New are the lines of Trust that the version in use does not have, and Gone those
	// that only it has.
	New, Gone []string
}

func (p *Plugins) stage(id, digest string) string {
	return filepath.Join(p.Folder, "waiting", id+"-"+digest)
}

// Prepare copies a project to where no agent can change it.
func (p *Plugins) Prepare(id string) (Copy, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.free(id); err != nil {
		return Copy{}, err
	}
	description, err := describe(filepath.Join(p.Projects, id), id)
	if err != nil {
		return Copy{}, err
	}
	waiting := filepath.Join(p.Folder, "waiting")
	if err := os.MkdirAll(waiting, 0o700); err != nil {
		return Copy{}, err
	}
	// Those of cards that nobody answered.
	if old, err := os.ReadDir(waiting); err == nil {
		for _, entry := range old {
			if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) > 60*24*time.Hour {
				_ = os.RemoveAll(filepath.Join(waiting, entry.Name()))
			}
		}
	}
	temporary, err := os.MkdirTemp(waiting, ".copy-")
	if err != nil {
		return Copy{}, err
	}
	defer os.RemoveAll(temporary)
	if err := copyPlugin(filepath.Join(p.Projects, id), temporary); err != nil {
		return Copy{}, err
	}
	// What is described is the copy, because the project can have changed meanwhile.
	if description, err = describe(temporary, id); err != nil {
		return Copy{}, err
	}
	out := Copy{ID: id, Version: description.Version}
	if out.Digest, err = digest(temporary); err != nil {
		return out, err
	}
	target := p.stage(id, out.Digest)
	if err := os.RemoveAll(target); err != nil {
		return out, err
	}
	if err := os.Rename(temporary, target); err != nil {
		return out, err
	}
	before := []string{}
	if installed, err := describe(p.own(id), id); err == nil {
		before = installed.Trust()
	}
	now := description.Trust()
	out.New = slices.DeleteFunc(slices.Clone(now), func(line string) bool { return slices.Contains(before, line) })
	out.Gone = slices.DeleteFunc(slices.Clone(before), func(line string) bool { return slices.Contains(now, line) })
	return out, nil
}

// Use puts a prepared copy into use at once and keeps the version before.
func (p *Plugins) Use(id, digest string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	from := p.stage(id, digest)
	if _, err := os.Stat(from); err != nil {
		return errors.New("this version is no longer there; install the plugin again")
	}
	if err := os.MkdirAll(filepath.Join(p.Folder, "before"), 0o700); err != nil {
		return err
	}
	if _, err := os.Stat(p.own(id)); err == nil {
		if err := os.RemoveAll(p.before(id)); err != nil {
			return err
		}
		if err := os.Rename(p.own(id), p.before(id)); err != nil {
			return err
		}
	}
	if err := os.Rename(from, p.own(id)); err != nil {
		return err
	}
	_, err := p.load(p.own(id), true)
	return err
}

// Undo changes the version in use and the one before. Doing it twice changes nothing.
func (p *Plugins) Undo(id string) (Copy, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if _, err := os.Stat(p.before(id)); err != nil || !filepath.IsLocal(id) {
		return Copy{}, errors.New("no earlier version of this plugin is kept")
	}
	aside := p.before(id) + ".aside"
	if err := errors.Join(os.RemoveAll(aside), os.Rename(p.before(id), aside)); err != nil {
		return Copy{}, err
	}
	if err := os.Rename(p.own(id), p.before(id)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return Copy{}, err
	}
	if err := os.Rename(aside, p.own(id)); err != nil {
		return Copy{}, err
	}
	service, err := p.load(p.own(id), true)
	if err != nil {
		return Copy{}, err
	}
	return Copy{ID: id, Version: service.Plugin.Version, Digest: service.Plugin.Digest}, nil
}

// Remove takes a plugin of the owner out of use. Its project stays.
func (p *Plugins) Remove(id string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !filepath.IsLocal(id) || p.shipped[id] {
		return nil // Those that came with Kami stay on offer.
	}
	if _, err := os.Stat(p.own(id)); err != nil {
		return nil
	}
	accounts.Unplug(id)
	return errors.Join(os.RemoveAll(p.own(id)), os.RemoveAll(p.before(id)))
}

// left are files of a project that a plugin does not need to run.
func left(name string) bool {
	base := filepath.Base(name)
	return strings.HasPrefix(base, ".") || base == "node_modules" || base == "answers"
}

// copyPlugin copies ordinary files only. A link could name a file of the Host.
func copyPlugin(from, to string) error {
	root, err := os.OpenRoot(from)
	if err != nil {
		return err
	}
	defer root.Close()
	files, size := 0, int64(0)
	return fs.WalkDir(root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if name != "." && left(name) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.IsDir() {
			return os.MkdirAll(filepath.Join(to, name), 0o755)
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("%s is a link or no ordinary file; put the file itself there", name)
		}
		in, err := root.Open(name)
		if err != nil {
			return err
		}
		defer in.Close()
		data, err := io.ReadAll(io.LimitReader(in, maxBytes+1))
		if err != nil {
			return err
		}
		if files, size = files+1, size+int64(len(data)); files > maxFiles || size > maxBytes {
			return fmt.Errorf("a plugin has at most %d files and %d MB", maxFiles, maxBytes>>20)
		}
		return os.WriteFile(filepath.Join(to, name), data, 0o644)
	})
}

// digest is the same for the same files.
func digest(folder string) (string, error) {
	sum := sha256.New()
	err := filepath.WalkDir(folder, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if name != folder && left(name) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		inside, _ := filepath.Rel(folder, name)
		fmt.Fprintf(sum, "%s %d\n", filepath.ToSlash(inside), len(data))
		_, _ = sum.Write(data)
		return nil
	})
	return hex.EncodeToString(sum.Sum(nil))[:16], err
}

// Check runs the examples of a project. It reaches no network.
func (p *Plugins) Check(ctx context.Context, id string) (Report, error) {
	if err := p.free(id); err != nil {
		return Report{}, err
	}
	folder := filepath.Join(p.Projects, id)
	if _, err := os.Stat(folder); err != nil {
		return Report{}, ErrNone
	}
	return p.check(ctx, folder, id)
}
