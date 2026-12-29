package selfchange

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/internal/durablefs"
	"kami/internal/keeper/protocol"
)

// The states of a change, as the owner sees them.
const (
	Looking    = "looking"    // Kami looks into what the owner wrote
	Waiting    = "waiting"    // for the owner to allow it
	Making     = "making"     // a coding agent is at work
	Checking   = "checking"   // the checks and a second agent
	Ready      = "ready"      // for the owner to install it
	Installing = "installing" // the recovery service puts it in place
	Installed  = "installed"  // the recovery service said so
	Returned   = "returned"   // Kami went back to the version before; Reason says why
	Refused    = "refused"    // by the owner
	Stopped    = "stopped"    // by the owner
	Settled    = "settled"    // without a new version; Reason says how
	Failed     = "failed"     // Reason says why
)

// Change is something about Kami that the owner wants to be different. A change that only
// turns others on or off, or brings them to a new release, has Sets.
type Change struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// Request is what the owner wrote, and Plan what they allowed.
	Request string `json:"request,omitempty"`
	Plan    string `json:"plan,omitempty"`
	Asked   string `json:"asked,omitempty"` // the chat it was asked in
	// From is the app that the owner asked in: browser, computer or phone.
	From string `json:"from,omitempty"`
	// Apps are those in which the plan says that it will show, and Shows where it does. A change from
	// before this was recorded has no Shows; one that looks like nothing has an empty list.
	Apps    []string  `json:"apps,omitempty"`
	Shows   []Show    `json:"shows"`
	State   string    `json:"state"`
	Reason  string    `json:"reason,omitempty"`
	Seen    bool      `json:"seen,omitempty"` // the chat it was asked in shows it no more
	Created time.Time `json:"created"`
	Updated time.Time `json:"updated"`
	// Approval is the card that waits, or was answered last.
	Approval string `json:"approval,omitempty"`

	// What was made: the difference between two commits.
	Base  string   `json:"base,omitempty"`
	Tip   string   `json:"tip,omitempty"`
	Files []string `json:"files,omitempty"`
	Task  string   `json:"task,omitempty"` // of the agent that makes it
	Ended *Ended   `json:"ended,omitempty"`
	Round int      `json:"round,omitempty"` // how often it went back to that agent
	Said  string   `json:"said,omitempty"`  // the last words of that agent

	// The version that has it, and all others that are in there, in their order.
	Version  string   `json:"version,omitempty"`
	Built    int      `json:"built,omitempty"`
	Commit   string   `json:"commit,omitempty"`
	Includes []string `json:"includes,omitempty"`
	Release  string   `json:"release,omitempty"`

	// What the checks and the second agent found in this version.
	Checked  bool               `json:"checked,omitempty"`
	Anyway   bool               `json:"anyway,omitempty"` // built although checks fail
	Trouble  string             `json:"trouble,omitempty"`
	Failures []protocol.Failure `json:"failures,omitempty"`
	OneWay   bool               `json:"oneWay,omitempty"`
	Shared   bool               `json:"shared,omitempty"` // it changes the Controller
	Review   string             `json:"review,omitempty"` // the task of the second agent
	Reviewed bool               `json:"reviewed,omitempty"`
	Findings string             `json:"findings,omitempty"`

	Sets *Sets `json:"sets,omitempty"`
}

// Sets is a new selection of the owner's changes.
type Sets struct {
	Wanted []string `json:"wanted"`
	Update bool     `json:"update,omitempty"` // to a new release
	// To is that release, as the recovery service calls it, if it is not installed yet.
	To string `json:"to,omitempty"`
	// Fitting is the change that an agent brings to the new release now, and Fitted are those
	// that it is done with.
	Fitting string          `json:"fitting,omitempty"`
	Fitted  map[string]Span `json:"fitted,omitempty"`
}

// Ended is how the work of an agent ended.
type Ended struct {
	State   string `json:"state"` // completed, failed or cancelled
	Answer  string `json:"answer,omitempty"`
	Problem string `json:"problem,omitempty"`
}

// Over tells whether nothing more happens to a change by itself.
func (c Change) Over() bool {
	return slices.Contains([]string{Installed, Returned, Refused, Stopped, Settled, Failed}, c.State)
}

type store struct {
	path    string
	mu      sync.Mutex
	changes []Change // the oldest first
	now     func() time.Time
}

func openStore(path string, now func() time.Time) (*store, error) {
	s := &store{path: path, now: now}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, durablefs.EnsureDirectory(filepath.Dir(path))
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &s.changes); err != nil {
		// Kami has to start without its list of changes. The versions themselves are elsewhere.
		s.changes = nil
		kept := path + ".damaged-" + now().UTC().Format("20060102T150405Z")
		slog.Error("the list of changes to Kami is damaged; starting without it", "error", err, "kept", kept)
		return s, os.Rename(path, kept)
	}
	return s, nil
}

func copied(c Change) Change {
	data, _ := json.Marshal(c)
	var out Change
	_ = json.Unmarshal(data, &out)
	return out
}

func (s *store) all() []Change {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Change, len(s.changes))
	for index, change := range s.changes {
		out[index] = copied(change)
	}
	return out
}

func (s *store) get(id string) (Change, error) {
	for _, change := range s.all() {
		if change.ID == id {
			return change, nil
		}
	}
	return Change{}, ErrUnknown
}

func (s *store) add(change Change) (Change, error) {
	// A version has this name, so it is made of small letters and digits.
	change.ID = "c" + strings.ToLower(rand.Text()[:8])
	change.Created = s.now()
	change.Updated = change.Created
	s.mu.Lock()
	defer s.mu.Unlock()
	return copied(change), s.save(append(slices.Clone(s.changes), change))
}

// edit changes one record. If the function returns an error, nothing changes.
func (s *store) edit(id string, edit func(*Change) error) (Change, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	index := slices.IndexFunc(s.changes, func(c Change) bool { return c.ID == id })
	if index < 0 {
		return Change{}, ErrUnknown
	}
	change := copied(s.changes[index])
	if err := edit(&change); err != nil {
		return copied(s.changes[index]), err
	}
	change.Updated = s.now()
	next := slices.Clone(s.changes)
	next[index] = change
	return copied(change), s.save(next)
}

func (s *store) save(changes []Change) error {
	data, err := json.MarshalIndent(changes, "", " ")
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(s.path), ".changes-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	if err = errors.Join(err, file.Sync(), file.Close()); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), s.path); err != nil {
		return err
	}
	s.changes = changes
	return durablefs.SyncDirectory(filepath.Dir(s.path))
}
