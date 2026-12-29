package keeper

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"kami/internal/durablefs"
)

// Factory is the ID of the version that came with the release.
const Factory = "factory"

// Version is one unit: when a change concerns both the Host and the Controller, they are put
// in place and taken back together.
type Version struct {
	ID    string `json:"id"` // Factory, or the commit that it was built from
	Title string `json:"title,omitempty"`
	// Host and Controller are image IDs. An empty one is that of the factory version.
	Host       string    `json:"host,omitempty"`
	Controller string    `json:"controller,omitempty"`
	Revision   string    `json:"revision,omitempty"` // of the release that it is based on
	Made       time.Time `json:"made"`
	// Copy is the data from before this version first ran, which an older one can read.
	Copy string `json:"copy,omitempty"`
	// Before is the version that ran until then.
	Before string `json:"before,omitempty"`
	// Release is set for a release of Kami, and not one that the owner changed.
	Release bool `json:"release,omitempty"`
	// On is the version with the release that this one was built on, if that is newer than
	// the one of the installation.
	On string `json:"on,omitempty"`
}

// The phases of a step. Each is saved before its work begins.
const (
	phaseStopping  = "stopping"  // the containers of the version before are ended
	phaseCopying   = "copying"   // the data is copied, and nothing runs
	phaseStarting  = "starting"  // the containers of the next version are created
	phaseReturning = "returning" // the containers of the version before are created again
	phaseRestoring = "restoring" // the data from before is put back, so it is not whole
)

// Step is a switch under way. It has all that is needed to undo it after a crash.
type Step struct {
	From    string    `json:"from"`
	To      string    `json:"to"`
	Phase   string    `json:"phase"`
	Started time.Time `json:"started"`
	// Recipes are those of the containers as they were. They hold secrets.
	Recipes []Recipe `json:"recipes"`
	Copy    string   `json:"copy,omitempty"`  // made in this step
	Newer   string   `json:"newer,omitempty"` // the data that a restored copy replaced
	// Reason is set when the step is a return.
	Reason string `json:"reason,omitempty"`
	// Safe starts the Host without the plugins that the owner added.
	Safe bool `json:"safe,omitempty"`
	// Restore is set when the owner chose older data, and not another version.
	Restore bool `json:"restore,omitempty"`
	// Tries counts how often its end failed. After triesAllowed it waits for the owner.
	Tries int `json:"tries,omitempty"`
}

const triesAllowed = 3

func (s *Step) stuck() bool { return s != nil && s.Tries >= triesAllowed }

// Waiting is an installed version that the owner has not yet said to keep.
type Waiting struct {
	Before string    `json:"before"`
	Until  time.Time `json:"until"`
	Copy   string    `json:"copy,omitempty"`
}

// Event is something that the owner hears of, once.
type Event struct {
	ID      string    `json:"id"`
	Kind    string    `json:"kind"` // installed, kept, returned, restored, replaced, not-replaced, failed
	Version string    `json:"version"`
	Reason  string    `json:"reason,omitempty"`
	At      time.Time `json:"at"`
}

// Account has the versions of one account's Host.
type Account struct {
	Versions []Version `json:"versions,omitempty"`
	Running  string    `json:"running"`
	// Kept is the last version that the owner said works, or Factory.
	Kept string `json:"kept"`
	// Earlier is the one that was kept before that.
	Earlier string `json:"earlier,omitempty"`
	// Newer is the copy of what the last restored one replaced. Nobody else has that data.
	Newer   string   `json:"newer,omitempty"`
	Waiting *Waiting `json:"waiting,omitempty"`
	Step    *Step    `json:"step,omitempty"`
	Events  []Event  `json:"events,omitempty"`
}

func (a *Account) version(id string) (Version, bool) {
	index := slices.IndexFunc(a.Versions, func(v Version) bool { return v.ID == id })
	if index < 0 {
		return Version{ID: Factory}, id == Factory
	}
	return a.Versions[index], true
}

// last is the version that worked before the one that runs.
func (a *Account) last() string {
	if a.Waiting != nil {
		return a.Waiting.Before
	}
	id := a.Kept
	if id == a.Running {
		id = a.Earlier
	}
	if _, known := a.version(id); !known {
		return Factory
	}
	return id
}

// old names the versions beyond the newest ones that nothing refers to.
func (a *Account) old(keep int) []Version {
	needed := []string{a.Running, a.Kept, a.Earlier}
	if a.Waiting != nil {
		needed = append(needed, a.Waiting.Before)
	}
	if a.Step != nil {
		needed = append(needed, a.Step.From, a.Step.To)
	}
	var out []Version
	for _, version := range a.Versions[:max(0, len(a.Versions)-keep)] {
		if !slices.Contains(needed, version.ID) {
			out = append(out, version)
		}
	}
	return out
}

// copyFor finds the data that a version can read when it follows another one: that from
// before the version after it first ran.
func (a *Account) copyFor(from, to string) string {
	found, seen := "", []string{}
	for id := from; id != to && !slices.Contains(seen, id); {
		version, known := a.version(id)
		if !known || version.Copy == "" {
			break
		}
		seen, found = append(seen, id), version.Copy
		id = version.Before
	}
	return found
}

// copies are those that a way back needs.
func (a *Account) copies() []string {
	names := []string{a.Newer, a.copyFor(a.Running, Factory)}
	for _, id := range []string{a.Running, a.Kept, a.Earlier} {
		version, _ := a.version(id)
		names = append(names, version.Copy)
	}
	if a.Waiting != nil {
		names = append(names, a.Waiting.Copy)
	}
	if a.Step != nil {
		names = append(names, a.Step.Copy, a.Step.Newer)
	}
	return slices.DeleteFunc(names, func(name string) bool { return name == "" })
}

func (a *Account) tell(kind, version, reason string, now time.Time) {
	a.Events = append(a.Events, Event{ID: fmt.Sprintf("%d-%s", now.UnixNano(), kind), Kind: kind, Version: version, Reason: reason, At: now})
	a.Events = a.Events[max(0, len(a.Events)-50):]
}

// State is everything that the recovery service remembers.
type State struct {
	// Release has the image IDs that came with the release.
	Release Version `json:"release"`
	// ControllerName is the name that Compose has for the Controller's image.
	ControllerName string `json:"controllerName,omitempty"`
	// Owner is the account that may change the Controller, which serves all accounts. With
	// only one account it is that one, and Owner can be empty.
	Owner string `json:"owner,omitempty"`
	// Code opens the recovery page. Programs in a Host can reach the page too.
	Code string `json:"code,omitempty"`
	// Newer is a release that can be installed, as of Looked.
	Newer  *Newer    `json:"newer,omitempty"`
	Looked time.Time `json:"looked,omitzero"`
	// Adopt is the Host image of a release that the owner kept and that has yet to become the
	// one of the installation.
	Adopt string `json:"adopt,omitempty"`
	// Up tells which programs are meant to run: the Hosts by their account, and "" for the
	// Controller. They start again after Docker or the computer did.
	Up       map[string]bool     `json:"up,omitempty"`
	Accounts map[string]*Account `json:"accounts"`
}

// Store keeps the State in one file, which is replaced as a whole.
type Store struct {
	path  string
	mu    sync.Mutex
	now   State
	write func(path string, data []byte) error
}

func OpenStore(folder string) (*Store, error) {
	if err := durablefs.EnsureDirectory(folder); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(folder, "state.json"), write: writeDurably, now: State{Accounts: map[string]*Account{}}}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &s.now); err != nil {
		return nil, fmt.Errorf("read %s: %w", s.path, err)
	}
	if s.now.Accounts == nil {
		s.now.Accounts = map[string]*Account{}
	}
	return s, nil
}

// Read returns a copy.
func (s *Store) Read() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.now.copy()
}

func (s State) copy() State {
	var out State
	data, err := json.Marshal(s)
	if err == nil {
		err = json.Unmarshal(data, &out)
	}
	if err != nil {
		panic(err) // Its types can always be written and read.
	}
	if out.Accounts == nil {
		out.Accounts = map[string]*Account{}
	}
	return out
}

// Change saves what edit does, or nothing if edit or saving fails. When it returns, the new
// state outlives a power cut.
func (s *Store) Change(edit func(*State) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.now.copy()
	if err := edit(&next); err != nil {
		return err
	}
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if err := s.write(s.path, data); err != nil {
		return err
	}
	s.now = next.copy() // edit may have put in what its caller changes later
	return nil
}

// ChangeAccount is Change for one account, which is made if it is new.
func (s *Store) ChangeAccount(id string, edit func(*State, *Account) error) error {
	return s.Change(func(state *State) error {
		account := state.Accounts[id]
		if account == nil {
			account = &Account{Running: Factory, Kept: Factory}
			state.Accounts[id] = account
		}
		return edit(state, account)
	})
}

func writeDurably(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".new-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	if err := errors.Join(err, file.Sync(), file.Close()); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return err
	}
	return durablefs.SyncDirectory(filepath.Dir(path))
}
