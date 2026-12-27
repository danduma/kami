package host

import (
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"slices"
	"sync"
	"time"

	"kami/harness/agent"
	"kami/harness/clock"
	"kami/internal/localstate"
)

// ownSignInsShown covers alerts that are read late, such as after a pause of the Host.
const ownSignInsShown = 14 * 24 * time.Hour

// ownSignIn is a sign-in that the owner completed through Kami.
type ownSignIn struct {
	Service string    `json:"service"`
	At      time.Time `json:"at"`
}

// ownSignIns remembers them, because the services write a security alert about each. The
// credentials do not say when they were given.
type ownSignIns struct {
	path string
	mu   sync.Mutex
}

func (s *ownSignIns) load() ([]ownSignIn, error) {
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var rows []ownSignIn
	err = json.Unmarshal(data, &rows)
	return rows, err
}

func recentSignIns(rows []ownSignIn) []ownSignIn {
	since := clock.Now().Add(-ownSignInsShown)
	return slices.DeleteFunc(rows, func(row ownSignIn) bool { return row.At.Before(since) })
}

func (s *ownSignIns) add(service string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.load()
	if err != nil {
		slog.Error("read the owner's sign-ins", "error", err) // They are written anew.
		rows = nil
	}
	data, err := json.Marshal(append(recentSignIns(rows), ownSignIn{service, clock.Now().UTC()}))
	if err == nil {
		err = localstate.WritePrivate(s.path, data)
	}
	if err != nil {
		slog.Error("remember a sign-in", "error", err)
	}
}

func (s *ownSignIns) section() []agent.RuntimeContextSection {
	s.mu.Lock()
	rows, err := s.load()
	s.mu.Unlock()
	if err != nil {
		slog.Error("read the owner's sign-ins", "error", err)
		return nil
	}
	if rows = recentSignIns(rows); len(rows) == 0 {
		return nil
	}
	data, _ := json.Marshal(rows)
	return []agent.RuntimeContextSection{{Name: "proactive:own-sign-ins", Text: "Sign-ins that the user completed through Kami, with the time when each was finished (UTC). Services mail a security alert about them. An alert about the same service or its company (ChatGPT and Codex are both OpenAI), from up to 20 minutes before to a few minutes after one of these, is about that sign-in: the user did it, so record it with stay_quiet and do not ask them about it. Do tell them about an alert that does not fit: another time, account or service, a second sign-in, a place where the user is not, or a change of password, recovery address or security settings. If they have said that they want no alerts of some kind, that comes first, also for one that does not fit: " + string(data)}}
}
