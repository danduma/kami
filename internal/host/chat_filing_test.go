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
		if err := filing.file(ctx, newChat{id: id}); err != nil {
			t.Fatal(err)
		}
		if got, err := f.topics.ChatTopic(id); err != nil || got != want {
			t.Fatalf("topic %q, want %q: %v", got, want, err)
		}
	}
	say("Hello")
	check(chat, "")
	say("Find train tickets")
	check(chat, "")
	if calls != 1 {
		t.Fatal("a follow-up restarted filing")
	}
	chat = uuid.NewString()
	if err := f.fixed.ensure(ctx, chat, "Tickets", defaultSessionWorkspace(f.root, chat)); err != nil {
		t.Fatal(err)
	}
	events = nil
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
	filing.judge = func(context.Context, string, string, string) (string, error) {
		say("Actually, something else")
		return "travel", nil
	}
	events = events[:1]
	other := uuid.NewString()
	if err := f.fixed.ensure(ctx, other, "Tickets", defaultSessionWorkspace(f.root, other)); err != nil {
		t.Fatal(err)
	}
	check(other, "")
}

func TestFilingRespectsMoveWhileWaiting(t *testing.T) {
	f := newAppChatFixture(t)
	id := uuid.NewString()
	if err := f.topics.MoveChat(t.Context(), id, "work"); err != nil {
		t.Fatal(err)
	}
	if moved, err := f.topics.FileChat(id, "travel"); err != nil || moved {
		t.Fatal(moved, err)
	}
	if got, err := f.topics.ChatTopic(id); err != nil || got != "work" {
		t.Fatal(got, err)
	}
}

func TestOnlyNewAppsAreFiled(t *testing.T) {
	f := newAppChatFixture(t)
	ctx := t.Context()
	old := f.app("Rail journeys", "")
	filing := chatFiling{chats: f.chats, topics: f.topics, pending: make(chan newChat, 4), judge: func(context.Context, string, string, string) (string, error) { return "travel", nil }}
	f.store.NewChat = filing.appCreated
	old.Title = "Train routes"
	if _, err := f.store.Update(ctx, old); err != nil {
		t.Fatal(err)
	}
	if err := f.store.MakeChat(ctx, old); err != nil {
		t.Fatal(err)
	}
	f.app("Business trips", "work")
	if len(filing.pending) != 0 {
		t.Fatal("rename, repair or an explicit placement triggered filing")
	}
	first := f.app("Plane tickets", "")
	if len(filing.pending) != 1 {
		t.Fatal("expected one new chat")
	}
	if err := filing.file(ctx, <-filing.pending); err != nil {
		t.Fatal(err)
	}
	if slug, err := f.topics.ChatTopic(first.Chat); err != nil || slug != "travel" {
		t.Fatal(slug, err)
	}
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
