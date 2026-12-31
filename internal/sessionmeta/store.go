// Package sessionmeta stores backend ownership outside the upstream v4 codec.
// Missing metadata denotes a legacy personal conversation.
package sessionmeta

import (
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"sort"
	"sync"

	"github.com/google/uuid"
	"kami/enginebridge"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

type Record struct {
	Environment map[string]string           `json:"environment,omitempty"`
	SessionID   string                      `json:"sessionId"`
	OwnerScope  string                      `json:"ownerScope"`
	Context     enginebridge.SessionContext `json:"context"`
	// Binding is the harness that actually runs the chat's turns. Missing is native.
	Binding *Binding `json:"binding,omitempty"`
}

// Binding records the route a chat uses now, which can differ from the owner's preferred
// route during an outage, and the private resumable state of each harness it used.
type Binding struct {
	// Active is the route of the last turn, in the shape of accountsettings.Route.Key.
	Active string `json:"active,omitempty"`
	// Reason says why Active differs from the preferred route, for people.
	Reason string `json:"reason,omitempty"`
	// Engines holds one entry per CLI route the chat has used, by route key.
	Engines map[string]EngineState `json:"engines,omitempty"`
	// Pending is a route the owner chose while a turn was running. It applies at the
	// next turn boundary.
	Pending string `json:"pending,omitempty"`
}

// EngineState is what Kami needs to resume one harness without repeating history.
type EngineState struct {
	Session enginebridge.SessionRef `json:"session"`
	// Synced is the number of durable chat events the harness has seen. A resumed session
	// gets only the events after it.
	Synced uint64 `json:"synced"`
	// Stale marks a session that must not be resumed: the history it saw was edited,
	// forgotten or deleted since.
	Stale bool `json:"stale,omitempty"`
	// Run is a submitted turn whose answer is not in the chat yet, and Through the last
	// chat event it carries. After a restart the same turn is followed, not sent again.
	Run     string `json:"run,omitempty"`
	Through uint64 `json:"through,omitempty"`
	// Context is a digest of each standing instruction the harness has, so that only
	// changes are sent again.
	Context []string `json:"context,omitempty"`
	// Answer is a digest of the harness's last answer, which the chat commits after
	// Synced was saved; it is not news to the harness on its next turn.
	Answer string `json:"answer,omitempty"`
	// Steers are messages that went into the running turn and have no place in the chat yet.
	Steers []EngineSteer `json:"steers,omitempty"`
}

// EngineSteer is a message of the chat's inbox, and the run that carries it.
type EngineSteer struct {
	Message string `json:"message"`
	Run     string `json:"run"`
	// Through is set once the message has its place in the chat, like that of the engine.
	Through uint64 `json:"through,omitempty"`
}
type Store struct {
	Root string
	mu   sync.Mutex
}

func Directory(dataRoot string) string {
	return filepath.Join(dataRoot, ".dsh", "storages", "session-metadata")
}
func Read(dataRoot, id string) (Record, error)  { return (&Store{Root: Directory(dataRoot)}).Read(id) }
func (s *Store) Read(id string) (Record, error) { return s.readLocked(id) }

// readLocked does not need the lock: a write replaces the file at once.
func (s *Store) readLocked(id string) (Record, error) {
	if uuid.Validate(id) != nil {
		return Record{}, os.ErrNotExist
	}
	data, err := os.ReadFile(filepath.Join(s.Root, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return Record{SessionID: id, OwnerScope: "personal"}, nil
	}
	if err != nil {
		return Record{}, err
	}
	var r Record
	if err = json.Unmarshal(data, &r); err != nil {
		return Record{}, err
	}
	if r.SessionID != id || r.OwnerScope == "" {
		return Record{}, errors.New("invalid session ownership metadata")
	}
	return r, nil
}
func (s *Store) Write(r Record) error {
	if uuid.Validate(r.SessionID) != nil || r.OwnerScope == "" {
		return errors.New("invalid session ownership metadata")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writeLocked(r)
}

func (s *Store) writeLocked(r Record) error {
	if err := durablefs.EnsureDirectory(s.Root); err != nil {
		return err
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return localstate.WritePrivate(filepath.Join(s.Root, r.SessionID+".json"), data)
}

// Environment reads generic per-session process settings. There is no
// token registry or callback into an upper service.
func (s *Store) Environment(id string) []string {
	record, err := s.Read(id)
	if err != nil {
		return nil
	}
	out := make([]string, 0, len(record.Environment))
	for key, value := range record.Environment {
		out = append(out, key+"="+value)
	}
	sort.Strings(out)
	return out
}

func (s *Store) ListScope(scope string) ([]Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := os.ReadDir(s.Root)
	if errors.Is(err, os.ErrNotExist) {
		return []Record{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []Record{}
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		id := e.Name()[:len(e.Name())-5]
		r, err := s.Read(id)
		if err != nil {
			// Its owner is unknown, so it belongs to no listed scope.
			slog.Warn("session ownership could not be read", "session", id, "error", err)
			continue
		}
		if r.OwnerScope == scope {
			out = append(out, r)
		}
	}
	return out, nil
}

// UpdateBinding changes the binding of a chat under the store lock. A chat without
// metadata is personal.
func (s *Store) UpdateBinding(id string, change func(*Binding) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.readLocked(id)
	if err != nil {
		return err
	}
	binding := Binding{}
	if record.Binding != nil {
		binding = *record.Binding
		binding.Engines = maps.Clone(binding.Engines)
	}
	if err := change(&binding); err != nil {
		return err
	}
	if binding.Active == "" && binding.Reason == "" && binding.Pending == "" && len(binding.Engines) == 0 {
		record.Binding = nil
	} else {
		record.Binding = &binding
	}
	return s.writeLocked(record)
}

func (s *Store) Delete(id string) error {
	if uuid.Validate(id) != nil {
		return errors.New("invalid session ID")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err := os.Remove(filepath.Join(s.Root, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
