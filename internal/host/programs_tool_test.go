package host

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/approvals"
	"kami/internal/connectors"
	"kami/internal/keeper/protocol"
	"kami/internal/programs"
)

// oneProgram is a recovery service that has every program up at once.
type oneProgram struct {
	mu  sync.Mutex
	now protocol.Programs
}

func (k *oneProgram) Programs(context.Context) (protocol.Programs, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.now, nil
}

func (k *oneProgram) PutProgram(_ context.Context, p protocol.Program, _ bool) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.now.Programs = []protocol.Running{{ID: p.ID, Name: p.Name, Version: p.Version, State: protocol.ProgramRunning, Port: 8090, Local: true, Address: "http://program-" + p.ID + ":8000"}}
	return nil
}
func (k *oneProgram) TurnProgram(context.Context, string, string) error { return nil }
func (k *oneProgram) CopyProgram(context.Context, string) (io.ReadCloser, error) {
	return nil, errors.New("no copy here")
}
func (k *oneProgram) LoadProgram(context.Context, string, io.Reader) error { return nil }
func (k *oneProgram) ProgramLog(context.Context, string) (map[string]string, error) {
	return nil, nil
}

type noAccounts struct{}

func (noAccounts) Add(context.Context, connectors.Input) (connectors.Connection, error) {
	return connectors.Connection{}, errors.New("refused")
}
func (noAccounts) Update(context.Context, string, connectors.Input) (connectors.Connection, error) {
	return connectors.Connection{}, nil
}
func (noAccounts) Remove(context.Context, string) error   { return nil }
func (noAccounts) List() ([]connectors.Connection, error) { return nil, nil }

// From the request in a chat over the owner's button to the report in that chat.
func TestAnAgentOffersAProgram(t *testing.T) {
	dir := t.TempDir()
	reports := make(chan approvals.Request, 2)
	desk, err := approvals.Open(approvals.Options{Path: filepath.Join(dir, "approvals.sqlite"), Report: func(_ context.Context, r approvals.Request) error { reports <- r; return nil }})
	if err != nil {
		t.Fatal(err)
	}
	defer desk.Close(context.Background())
	keeper := &oneProgram{now: protocol.Programs{Local: true, Free: 50e9, Memory: 8e9, Used: 1e9}}
	beside, err := programs.Open(programs.Options{Folder: filepath.Join(dir, "programs"), Keeper: keeper, Accounts: noAccounts{}, Approvals: desk})
	if err != nil {
		t.Fatal(err)
	}
	if err := desk.Start(); err != nil {
		t.Fatal(err)
	}
	running, stop := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); beside.Run(running) }()
	defer func() { stop(); <-done }()

	scope := connectors.Scope{All: true, Origin: approvals.Origin{Chat: "main"}}
	tool := programTool{programs: beside, scope: func(context.Context) connectors.Scope { return scope }}
	call := func(args string) (string, error) {
		t.Helper()
		if err := tool.Validate(json.RawMessage(args)); err != nil {
			t.Fatal(err)
		}
		return tool.Execute(t.Context(), json.RawMessage(args))
	}
	if out, err := call(`{"operation":"list"}`); err != nil || !strings.Contains(out, `"twenty"`) {
		t.Fatalf("list: %s %v", out, err)
	}
	out, err := call(`{"operation":"install","id":"twenty","reason":"The Customers app has no steps that run by themselves."}`)
	if err != nil || !strings.Contains(out, "waiting") {
		t.Fatalf("install: %s %v", out, err)
	}
	if now, _ := keeper.Programs(t.Context()); len(now.Programs) != 0 {
		t.Fatal("it was installed before the owner allowed it")
	}
	open, err := desk.Waiting()
	if err != nil || len(open) != 1 || open[0].Title != "Install Twenty" {
		t.Fatalf("cards: %+v %v", open, err)
	}
	if _, err := desk.Answer(open[0].ID, open[0].Hash, true); err != nil {
		t.Fatal(err)
	}
	select {
	case r := <-reports:
		if r.State != approvals.Done || !strings.Contains(r.Outcome, "Twenty") || !strings.Contains(r.Outcome, "http://localhost:8090") {
			t.Fatalf("report: %+v", r)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("nobody was told that it runs")
	}
	if out, err := call(`{"operation":"list"}`); err != nil || strings.Contains(strings.ToLower(out), "password\"") {
		t.Fatalf("list afterwards: %s %v", out, err)
	}
	if _, err := call(`{"operation":"install","id":"invoice-ninja"}`); err == nil || !strings.Contains(err.Error(), "mail address") {
		t.Fatalf("without the address for the first account: %v", err)
	}
	scope.ReadOnly = true
	if _, err := call(`{"operation":"remove","id":"twenty"}`); err == nil {
		t.Fatal("removed where only looking is allowed")
	}
}
