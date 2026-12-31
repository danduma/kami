package cliagent

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kami/enginebridge"
	"kami/internal/cliagents"
)

// openings remembers with what the CLI was opened, and answers a pick with what was asked.
type openings struct {
	*fixtureBackend
	opened []cliagents.OpenSession
}

func (b *openings) Pick(ctx context.Context, r cliagents.Request) (cliagents.Picked, error) {
	p, err := b.fixtureBackend.Pick(ctx, r)
	p.Model = r.Model
	if r.Named && r.Model == "" {
		p.Model, p.Effort = "usual", "medium"
	}
	return p, err
}

func (b *openings) Open(ctx context.Context, o cliagents.OpenSession) (*cliagents.Connection, error) {
	b.mu.Lock()
	b.opened = append(b.opened, o)
	b.mu.Unlock()
	return b.fixtureBackend.Open(ctx, o)
}

func TestAnotherModelContinuesTheSameConversation(t *testing.T) {
	first := fixture(t, anyTurn(endTurn))
	recorded, err := os.ReadFile(first)
	if err != nil {
		t.Fatal(err)
	}
	resumed := strings.Replace(string(recorded), `"method":"thread/start","params":{"cwd":"$cwd","approvalPolicy":"never","sandbox":"danger-full-access"}`,
		`"method":"thread/resume","params":{"threadId":"fixture","excludeTurns":true,"...":true}`, 1)
	second, third := filepath.Join(t.TempDir(), "second.jsonl"), filepath.Join(t.TempDir(), "third.jsonl")
	for _, path := range []string{second, third} {
		if err := os.WriteFile(path, []byte(resumed), 0600); err != nil {
			t.Fatal(err)
		}
	}
	backend := &openings{fixtureBackend: &fixtureBackend{t: t, recordings: []string{first, second, third}}}
	root := t.TempDir()
	open := func() *Engine {
		e, err := Open(t.Context(), Options{Root: root, Backend: backend})
		if err != nil {
			t.Fatal(err)
		}
		return e
	}
	e := open()
	s, err := e.Create(t.Context(), enginebridge.SessionOptions{Scope: "chat:one", Workspace: t.TempDir(), Agent: enginebridge.AgentChoice{Model: "small"}})
	if err != nil {
		t.Fatal(err)
	}
	say := func(s enginebridge.Session, text string) {
		t.Helper()
		r, err := s.Submit(t.Context(), input(text))
		if err != nil {
			t.Fatal(err)
		}
		if st := await(t, s, r); st.Execution != "completed" {
			t.Fatalf("%s: %+v %+v", text, st, st.Failure)
		}
	}
	say(s, "one")
	if err := e.Choose(t.Context(), s.Ref(), enginebridge.AgentChoice{Model: "large", Effort: "high"}); err != nil {
		t.Fatal(err)
	}
	say(s, "two")
	// The choice of the owner survives a restart of the Host before the next message.
	if err := e.Choose(t.Context(), s.Ref(), enginebridge.AgentChoice{}); err != nil {
		t.Fatal(err)
	}
	if err := e.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
	e = open()
	t.Cleanup(func() { _ = e.Close(context.Background()) })
	if s, err = e.Resume(t.Context(), s.Ref()); err != nil {
		t.Fatal(err)
	}
	say(s, "three")

	var got []string
	for _, o := range backend.opened {
		got = append(got, strings.Join([]string{o.SessionID, o.Picked.Account.ID, o.Picked.Model, o.Effort}, "/"))
	}
	// Without a chosen model the usual one is named, or the CLI would keep the one before.
	if want := []string{"/first/small/", "fixture/first/large/high", "fixture/first/usual/medium"}; !slices.Equal(got, want) {
		t.Fatalf("opened %q, want %q", got, want)
	}
}

func TestTheSameModelKeepsTheCLIOpen(t *testing.T) {
	e, b := testEngine(t, t.TempDir(), fixture(t, anyTurn(endTurn)))
	s := newSession(t, e)
	r, err := s.Submit(t.Context(), input("one"))
	if err != nil {
		t.Fatal(err)
	}
	await(t, s, r)
	if err := e.Choose(t.Context(), s.Ref(), enginebridge.AgentChoice{}); err != nil {
		t.Fatal(err)
	}
	raw := s.(*session)
	raw.mu.Lock()
	defer raw.mu.Unlock()
	if raw.rest || raw.data.Chosen || raw.conn == nil || b.opened != 1 {
		t.Fatal("an unchanged choice closed the CLI")
	}
}

func TestOnlyATaskMustSaySomething(t *testing.T) {
	silent := `{"out":{"method":"turn/completed","params":{"threadId":"fixture","turn":{"id":"turn-one","status":"completed"}}}}
`
	for chat, want := range map[string]string{"": "Completed the turn.", "chat-one": ""} {
		e, _ := testEngine(t, t.TempDir(), fixture(t, anyTurn(silent)))
		s, err := e.Create(t.Context(), enginebridge.SessionOptions{Scope: "application:one", Chat: chat, Workspace: t.TempDir()})
		if err != nil {
			t.Fatal(err)
		}
		r, err := s.Submit(t.Context(), input("one"))
		if err != nil {
			t.Fatal(err)
		}
		if st := await(t, s, r); st.Execution != "completed" {
			t.Fatalf("%+v", st)
		}
		out, err := s.Result(t.Context(), r)
		if err != nil || len(out.Content) != 1 || out.Content[0].Text != want {
			t.Errorf("chat %q: %+v %v", chat, out, err)
		}
	}
}
