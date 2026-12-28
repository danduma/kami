// Package accountplugins loads the plugins for accounts, and runs their programs. A
// program is locked in: it has no network and no files but its own folder, and gets
// everything else by asking Kami, which keeps the keys and decides what may go out.
package accountplugins

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/executor"
	"kami/thirdparty/accounts"
)

type Options struct {
	// Shipped are the plugins that come with Kami, with their runtime.mjs.
	Shipped fs.FS
	// Folder keeps the programs. Its folder "own" is for plugins that did not come with
	// Kami, one folder each.
	Folder string
	// Projects is where the plugins of the owner are written, one folder each. A plugin
	// that runs is a copy, so nothing that happens here reaches it before it is installed.
	Projects string
	Node     string
	Private  string // The Host's own folder, closed to every program.
	Programs driver.Programs
	// Resting leaves out the plugins that did not come with Kami, until Resume.
	Resting bool
}

// Plugins are the plugins for accounts that this Kami has.
type Plugins struct {
	Options
	mu      sync.Mutex
	shipped map[string]bool
}

func (p *Plugins) own(id string) string { return filepath.Join(p.Folder, "own", id) }
func (p *Plugins) runtime() string      { return filepath.Join(p.Folder, "programs", "runtime.mjs") }

// Load reads every plugin and offers its service. One that cannot be read is left out.
func Load(o Options) (*Plugins, error) {
	p := &Plugins{Options: o, shipped: map[string]bool{}}
	programs := filepath.Join(o.Folder, "programs")
	if err := os.RemoveAll(programs); err != nil { // Those of the Kami before.
		return nil, err
	}
	if err := os.CopyFS(programs, o.Shipped); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(o.Folder, "own"), 0o700); err != nil {
		return nil, err
	}
	parents := []string{filepath.Join(o.Folder, "own"), programs} // Kami's own replace others of the same name.
	if o.Resting {
		parents = parents[1:]
	}
	if err := p.loadAll(parents); err != nil {
		return nil, err
	}
	return p, nil
}

// Resume loads the owner's plugins that Resting left out.
func (p *Plugins) Resume() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.loadAll([]string{filepath.Join(p.Folder, "own")})
}

func (p *Plugins) loadAll(parents []string) error {
	programs := filepath.Join(p.Folder, "programs")
	for _, parent := range parents {
		entries, err := os.ReadDir(parent)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			if parent == programs {
				p.shipped[entry.Name()] = true
			} else if p.shipped[entry.Name()] {
				continue
			}
			if _, err := p.load(filepath.Join(parent, entry.Name()), parent != programs); err != nil {
				slog.Error("load a plugin for accounts", "plugin", entry.Name(), "error", err)
			}
		}
	}
	return nil
}

func describe(folder, id string) (accounts.Description, error) {
	data, err := os.ReadFile(filepath.Join(folder, "connector.json"))
	if err != nil {
		return accounts.Description{}, err
	}
	description, err := accounts.ReadDescription(data)
	if err != nil {
		return description, fmt.Errorf("connector.json: %w", err)
	}
	if description.ID != id {
		return description, fmt.Errorf("the folder has another name than the plugin %q", description.ID)
	}
	return description, nil
}

func (p *Plugins) load(folder string, own bool) (accounts.Service, error) {
	description, err := describe(folder, filepath.Base(folder))
	if err != nil {
		return accounts.Service{}, err
	}
	service := description.Service(p.runner(folder, p.runtime()))
	if own {
		service.Plugin.Own, service.Plugin.Trust = true, description.Trust()
	}
	if service.Plugin.Digest, err = digest(folder); err != nil {
		return service, err
	}
	return service, accounts.Plug(service)
}

// Broken is a mistake in a program, with the place where it happened.
type Broken struct{ Message, Output string }

func (b *Broken) Error() string { return b.Message }

// limit is for one job. Reading a large account takes the longest.
const limit = 30 * time.Minute

func (o Options) runner(folder, runtime string) accounts.RunProgram {
	return func(ctx context.Context, job accounts.Job, answer func(context.Context, string, json.RawMessage) (any, error)) (json.RawMessage, error) {
		ctx, cancel := context.WithTimeout(ctx, limit)
		defer cancel()
		first, err := json.Marshal(job)
		if err != nil {
			return nil, err
		}
		temporary, err := os.MkdirTemp("", "kami-account-")
		if err != nil {
			return nil, err
		}
		defer os.RemoveAll(temporary)
		session := uuid.NewString()
		process, err := driver.Start(driver.Environment{
			Binary: o.Node, Private: temporary, Files: temporary, Programs: o.Programs,
			Variables: []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + temporary, "TMPDIR=" + temporary, driver.SessionVariable + "=" + session},
			Access:    executor.Access{Own: []string{temporary}, Read: []string{folder, runtime}, Hidden: []string{o.Private}, Groups: cliagents.Groups(session), Offline: true},
		}, temporary, runtime, filepath.Join(folder, "main.mjs"))
		if err != nil {
			return nil, err
		}
		defer func() { _ = process.Stop(nil) }()
		defer context.AfterFunc(ctx, func() { _ = process.Stop(nil) })()
		if err := process.WriteLine(ctx, first); err != nil {
			return nil, err
		}
		var calls sync.WaitGroup
		defer calls.Wait()
		defer cancel()
		// The first cause counts: a program that hears of it ends with words of its own.
		var mu sync.Mutex
		var cause error
		for {
			line, err := process.ReadLine()
			if err != nil {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				return nil, fmt.Errorf("the plugin stopped: %s", process.Exit().Stderr)
			}
			var said struct {
				ID     int             `json:"id"`
				Call   string          `json:"call"`
				Input  json.RawMessage `json:"input"`
				Done   json.RawMessage `json:"done"`
				Failed *string         `json:"failed"`
				Status int             `json:"status"`
				Output string          `json:"output"`
			}
			if err := json.Unmarshal(line, &said); err != nil {
				return nil, errors.New("the plugin sent a line that cannot be read")
			}
			switch {
			case said.Failed != nil:
				calls.Wait()
				if cause != nil {
					return nil, cause
				}
				if output := said.Output; output != "" {
					return nil, &Broken{Message: *said.Failed, Output: output}
				}
				if said.Status != 0 {
					return nil, &accounts.Error{Service: "The service", Status: said.Status, Detail: *said.Failed}
				}
				return nil, errors.New(*said.Failed)
			case said.ID == 0:
				return bytes.Clone(said.Done), nil
			}
			calls.Go(func() {
				reply := map[string]any{"id": said.ID}
				if result, err := answer(ctx, said.Call, said.Input); err != nil {
					mu.Lock()
					if cause == nil {
						cause = err
					}
					mu.Unlock()
					reply["error"] = err.Error()
				} else {
					reply["result"] = result
				}
				if data, err := json.Marshal(reply); err == nil {
					_ = process.WriteLine(ctx, data)
				}
			})
		}
	}
}
