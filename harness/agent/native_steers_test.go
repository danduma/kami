package agent

import (
	"context"
	"encoding/json"
	"testing"

	sessionformat "kami/harness/session"
	session "kami/internal/modeldata"
)

type steeredModel struct {
	started chan *Steers
	release chan string
}

func (m *steeredModel) Complete(ctx context.Context, _ []Message, _ []ToolSpec) (session.AssistantMessage, error) {
	m.started <- SteersFromContext(ctx)
	return session.AssistantMessage{Content: <-m.release}, nil
}

// What the person writes starts a turn when none runs, and otherwise joins the one that runs.
// The model hears of it at once, and one that said nothing until then is not asked why.
func TestAMessageOfThePersonJoinsTheTurnThatRuns(t *testing.T) {
	s, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: "native-join", CreatedAt: 1}, &nativeTestJournal{})
	if err != nil {
		t.Fatal(err)
	}
	model := &steeredModel{started: make(chan *Steers), release: make(chan string)}
	loop, err := NewNativeLoop(s, model, "provider", "model", "prompt", nil, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	say := func(id string) {
		message, _ := json.Marshal(nativeTextMessage(id, "user", map[string]any{"kind": "user"}, "words of "+id))
		if _, err := loop.JoinMessage(t.Context(), message); err != nil {
			t.Fatal(err)
		}
	}
	say("first")
	if inbox := s.Inbox(); len(inbox.NextTurn) != 1 || len(inbox.NextStep) != 0 {
		t.Fatalf("without a turn: %+v", inbox)
	}
	answer := make(chan string)
	go func() {
		_, text, err := loop.RunNext(t.Context())
		if err != nil {
			text = err.Error()
		}
		answer <- text
	}()
	step := <-model.started
	if len(step.Claimed) != 1 || step.Claimed[0] != "first" || len(step.Waiting()) != 0 {
		t.Fatalf("first step: %v %v", step.Claimed, step.Waiting())
	}
	changed := step.Changed()
	say("second")
	<-changed
	if waiting := step.Waiting(); len(waiting) != 1 || waiting[0].SourceID != "second" || waiting[0].Content != "words of second" {
		t.Fatalf("waiting: %+v", waiting)
	}
	model.release <- ""
	if step = <-model.started; len(step.Claimed) != 1 || step.Claimed[0] != "second" {
		t.Fatalf("second step: %v", step.Claimed)
	}
	model.release <- "done"
	if text := <-answer; text != "done" {
		t.Fatalf("answer %q", text)
	}
	users, turns := 0, 0
	for _, event := range s.DurableEvents() {
		switch event.Type {
		case "user/message":
			users++
		case "turn/start":
			turns++
		}
	}
	if users != 2 || turns != 1 {
		t.Fatalf("%d messages in %d turns", users, turns)
	}
}
