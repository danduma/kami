package host

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	sessionformat "kami/harness/session"
)

func TestSideChatFiling(t *testing.T) {
	f := newAppChatFixture(t)
	ctx := t.Context()
	chat := uuid.NewString()
	if err := f.fixed.ensure(ctx, chat, "Hello", defaultSessionWorkspace(f.root, chat)); err != nil {
		t.Fatal(err)
	}
	var events []sessionformat.Event
	say := func(text string) {
		events = append(events, sessionformat.Event{Type: "user/message", Data: mustJSON(map[string]any{"source": map[string]string{"kind": "user"}, "content": []map[string]string{{"type": "text", "text": text}}})})
	}
	f.native.ReadSession = func(context.Context, string) (sessionformat.PhysicalArtifact, error) {
		return sessionformat.PhysicalArtifact{Events: events}, nil
	}
	calls := 0
	filing := chatFiling{chats: f.chats, topics: f.topics, judge: func(_ context.Context, id, _, data string) (string, error) {
		calls++
		if !strings.Contains(data, "travel") {
			t.Fatal(data)
		}
		if strings.Contains(data, "train tickets") || strings.Contains(data, "Flight tracker") {
			return "travel", nil
		}
		return "-", nil
	}}
	check := func(id, want string) {
		t.Helper()
		if err := filing.file(ctx, id); err != nil {
			t.Fatal(err)
		}
		if got, err := f.topics.ChatTopic(id); err != nil || got != want {
			t.Fatalf("topic %q, want %q: %v", got, want, err)
		}
	}
	say("Hello")
	check(chat, "")
	check(chat, "")
	if calls != 1 {
		t.Fatal(calls)
	}
	say("Find train tickets")
	check(chat, "travel")
	if err := f.topics.MoveChat(ctx, chat, ""); err != nil {
		t.Fatal(err)
	}
	say("More train tickets")
	check(chat, "")
	if calls != 2 {
		t.Fatal(calls)
	}
	app := f.app("Flight tracker", "")
	check(app.Chat, "travel")
	if _, err := f.store.SetTopic(ctx, app.ID, ""); err != nil {
		t.Fatal(err)
	}
	check(app.Chat, "")
	check(f.app("Flight tracker 2", "work").Chat, "work")
}

func TestFilingRespectsMoveWhileWaiting(t *testing.T) {
	f := newAppChatFixture(t)
	id := uuid.NewString()
	if err := f.topics.MoveChat(t.Context(), id, "work"); err != nil {
		t.Fatal(err)
	}
	if moved, err := f.topics.FileChat(id, "rev", "travel"); err != nil || moved {
		t.Fatal(moved, err)
	}
	if got, err := f.topics.ChatTopic(id); err != nil || got != "work" {
		t.Fatal(got, err)
	}
}

func TestFilingExistingAndNewApps(t *testing.T) {
	f := newAppChatFixture(t)
	first := f.app("Rail journeys", "")
	filing := chatFiling{chats: f.chats, topics: f.topics, pending: make(chan string, 4), judge: func(context.Context, string, string, string) (string, error) { return "travel", nil }}
	f.chats.created = filing.enqueue
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); filing.run(ctx) }()
	defer func() { cancel(); <-done }()
	filed := func(chat string) {
		eventually(t, "app in Travel", func() bool { slug, err := f.topics.ChatTopic(chat); return err == nil && slug == "travel" })
	}
	filed(first.Chat)
	filed(f.app("Plane tickets", "").Chat)
	if _, err := f.store.SetTopic(ctx, first.ID, ""); err != nil {
		t.Fatal(err)
	}
	if err := f.store.FileApp(ctx, first.ID, "work"); err != nil {
		t.Fatal(err)
	}
	if slug, err := f.topics.ChatTopic(first.Chat); err != nil || slug != "" {
		t.Fatal(slug, err)
	}
}
