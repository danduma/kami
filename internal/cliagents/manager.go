package cliagents

import (
	"context"
	"errors"
	"sync"
	"time"

	"kami/enginebridge"
	"kami/harness/clock"
	"kami/internal/cliagents/driver"
)

// Manager is the common account resolver and process factory for tasks, helpers
// and helpers. The engine owns run state; Accounts owns login and quota state.
type Manager struct{ Accounts *Accounts }

type OpenSession struct {
	ID, Token, SessionID, Workspace, Context, Effort string
	Picked                                           Picked
	AlsoWrite                                        []string
	Change                                           string
	Variables                                        []string
	Channel, Chat                                    string
	ReadOnly                                         bool
	Tools                                            driver.ToolServer
}

// Connection proves the exact installed versions used by this conversation.
// Drivers can replace their process between turns; Completed records the latest
// process's version rather than whatever happens to be installed at completion.
type Connection struct {
	driver.Conn
	Completed func() error
}

func (m *Manager) Pick(ctx context.Context, r Request) (Picked, error) {
	return m.Accounts.Pick(ctx, r)
}
func (m *Manager) Observe(id string, e driver.Event)        { m.Accounts.Observe(id, e) }
func (m *Manager) RanOut(id, model string, until time.Time) { m.Accounts.RanOut(id, model, until) }
func (m *Manager) Activity() (bool, time.Time) {
	statuses, err := m.Accounts.Status()
	if err != nil {
		return false, time.Time{}
	}
	var since time.Time
	for _, s := range statuses {
		if s.SignIn != nil && !s.SignIn.ended() {
			if since.IsZero() {
				since = clock.Now()
			}
		}
	}
	return !since.IsZero(), since
}
func (m *Manager) Open(ctx context.Context, o OpenSession) (*Connection, error) {
	var d driver.Driver
	switch o.Picked.Account.CLI {
	case Codex:
		d = driver.Codex{}
	case Claude:
		d = driver.Claude{}
	case Agy:
		d = driver.ACP{}
	case OpenCode:
		d = driver.OpenCode{}
	default:
		return nil, errors.New("unknown agent CLI")
	}
	var mu sync.Mutex
	var latest *Use
	process := func(context.Context) (driver.Lease, error) {
		logins := func() int {
			m.Accounts.mu.Lock()
			defer m.Accounts.mu.Unlock()
			return m.Accounts.stateLocked(o.Picked.Account.ID).logins
		}
		before := logins()
		use, err := m.Accounts.Installs.Use(o.Picked.Account.CLI)
		if err != nil {
			return driver.Lease{}, err
		}
		s := Session{ID: o.ID, Token: o.Token, Account: o.Picked.Account, Version: use.Version, Workspace: o.Workspace, AlsoWrite: o.AlsoWrite, Variables: o.Variables, Channel: o.Channel, Chat: o.Chat, ReadOnly: o.ReadOnly, Change: o.Change}
		env, err := m.Accounts.Environments.Open(s)
		if err != nil {
			use.Done()
			return driver.Lease{}, err
		}
		mu.Lock()
		latest = use
		mu.Unlock()
		return driver.Lease{Environment: env, Done: use.Done, Outdated: func() bool { return logins() != before || use.Outdated() }}, nil
	}
	version := func() string {
		mu.Lock()
		defer mu.Unlock()
		if latest == nil {
			return ""
		}
		return latest.Version
	}
	cli, installs := o.Picked.Account.CLI, m.Accounts.Installs
	conn, err := d.Open(ctx, driver.Options{Process: process, SessionID: o.SessionID, Workspace: o.Workspace, Context: o.Context, Model: o.Picked.Model, Effort: o.Effort, Tools: o.Tools})
	if err != nil {
		var failure *enginebridge.Error
		if errors.As(err, &failure) {
			installs.Suspect(cli, version(), failure)
		}
		return nil, err
	}
	return &Connection{Conn: watchRelease(conn, func(failure *enginebridge.Error) { installs.Suspect(cli, version(), failure) }), Completed: func() error {
		mu.Lock()
		use := latest
		mu.Unlock()
		if use == nil {
			return nil
		}
		return use.Completed()
	}}, nil
}

// watchRelease tells suspect of each failed turn, so that a release that breaks
// the protocol on ordinary runs is noticed. The events are passed on unchanged and
// in order.
func watchRelease(conn driver.Conn, suspect func(*enginebridge.Error)) driver.Conn {
	w := &watched{Conn: conn, events: make(chan driver.Event)}
	go func() {
		defer close(w.events)
		for event := range conn.Events() {
			if event.Kind == driver.TurnEnded && event.Failure != nil {
				suspect(event.Failure)
			}
			w.events <- event
		}
	}()
	return w
}

type watched struct {
	driver.Conn
	events chan driver.Event
}

func (w *watched) Events() <-chan driver.Event { return w.events }
