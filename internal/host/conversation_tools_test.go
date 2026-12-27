package host

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/harness/clock"
	"kami/harness/memory"
	"kami/harness/schedule"
	sessionformat "kami/harness/session"
	"kami/internal/engineadapters/cliagent"
	"kami/internal/sessionmeta"
)

// conversationChat writes a chat header to disk, as the Host does when a chat is made.
func conversationChat(t *testing.T, root string) string {
	t.Helper()
	id := uuid.NewString()
	store := sessionformat.FileStore{Root: sessionLogRoot(root), ProjectCWD: root, Claim: func(context.Context, string) (func(), error) { return func() {}, nil }}
	journal, err := store.Create(t.Context(), sessionformat.Header{Type: "session", Version: sessionformat.Version, ID: id, CreatedAt: clock.Now().UnixMilli(), CWD: root})
	if err != nil {
		t.Fatal(err)
	}
	if err := journal.Close(); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestConversationToolsScopeACLIToTheChatItRuns(t *testing.T) {
	root := t.TempDir()
	chat := conversationChat(t, root)
	service, err := schedule.NewService(schedule.FileStore{Path: filepath.Join(t.TempDir(), "schedule.json")}, func(context.Context, string) (string, error) { return "", nil })
	if err != nil {
		t.Fatal(err)
	}
	if err := service.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(service.Close)
	notes := memory.NewFolder(t.TempDir())
	source := &cliToolSource{root: root, presets: newHostPresetRegistry(), schedule: service, memory: notes, chatTurn: func(string) uint64 { return 7 }}
	settings, _ := hostTestAccount(t)
	conversations := newHostConversations(settings, &sessionmeta.Store{Root: t.TempDir()}, func() *hostCLIAgents { return nil }, nil, nil, nil)
	conversations.questions, err = openChatQuestions(filepath.Join(t.TempDir(), "q.json"), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	catalog := cliToolCatalog{source: source.tools, chat: conversations.sessionTools}
	session := cliagent.ToolSession{Session: enginebridge.SessionRef{Handle: "chat-session"}, Run: enginebridge.RunRef{Handle: "run-1"}, Options: enginebridge.SessionOptions{Chat: chat, Scope: chatScope(chat)}}
	available, err := catalog.tools(t.Context(), session)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]agent.Tool{}
	for _, tool := range available {
		names[tool.Spec().Name] = tool
	}
	for _, want := range []string{"memory", "schedule_create", "schedule_edit", "ask_owner", "list_routes"} {
		if names[want] == nil {
			t.Fatalf("a CLI that runs a chat lacks %s; it has %v", want, keys(names))
		}
	}
	if names["ask_kami"] != nil {
		t.Fatal("a chat harness asks Kami instead of the owner")
	}
	scope, _, err := source.scope(t.Context(), session)
	if err != nil {
		t.Fatal(err)
	}
	if scope.Origin.Chat != chat || scope.Origin.Task != turnTask(7) || scope.Unattended {
		t.Fatalf("scope %+v", scope)
	}
	// A preference saved through the CLI is in the same notes that the native runtime reads.
	save := json.RawMessage(`{"action":"save","place":"me","title":"Window seats","type":"Preference","description":"The owner prefers window seats on trains.","body":"Window seats on trains."}`)
	if _, err := names["memory"].Execute(t.Context(), save); err != nil {
		t.Fatal(err)
	}
	found, err := names["memory"].Execute(t.Context(), json.RawMessage(`{"action":"search","query":"window seats"}`))
	if err != nil || !strings.Contains(found, "Window") {
		t.Fatalf("search %q %v", found, err)
	}
	note, err := notes.Read("me/preferences.md")
	if err != nil || !strings.Contains(note.Body, "Window seats") {
		t.Fatalf("note %+v %v", note, err)
	}
}

func keys(m map[string]agent.Tool) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestConversationToolsQuestionIsAnsweredOnceAcrossARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "questions.json")
	chat := uuid.NewString()
	var mu sync.Mutex
	delivered := map[string]string{}
	fails := true
	deliver := func(_ context.Context, to, id, text string) error {
		mu.Lock()
		defer mu.Unlock()
		if fails {
			return context.DeadlineExceeded // the Host stops before the chat has it
		}
		if _, again := delivered[id]; again {
			t.Errorf("answer %s delivered twice", id)
		}
		delivered[id] = to + ": " + text
		return nil
	}
	var events []string
	questions, err := openChatQuestions(path, func(name string, _ any) { events = append(events, name) }, deliver)
	if err != nil {
		t.Fatal(err)
	}
	tool := askOwner{questions: questions, chat: chat, run: "run-1"}
	out, err := tool.Execute(t.Context(), json.RawMessage(`{"question":"Which day should I book?","options":["Friday","Saturday"]}`))
	if err != nil {
		t.Fatal(err)
	}
	var pending struct {
		QuestionID string `json:"question_id"`
	}
	if err := json.Unmarshal([]byte(out), &pending); err != nil || pending.QuestionID == "" {
		t.Fatalf("ask_owner returned %q", out)
	}
	if got := questions.Pending(chat); len(got) != 1 || got[0].Options[1] != "Saturday" {
		t.Fatalf("pending %+v", got)
	}
	if _, err := questions.Answer(t.Context(), pending.QuestionID, "Saturday"); err == nil {
		t.Fatal("a failed delivery was reported as done")
	}
	// After a restart the recorded answer is delivered once, tagged with its question.
	restarted, err := openChatQuestions(path, nil, deliver)
	if err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	fails = false
	mu.Unlock()
	if err := restarted.Redeliver(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := restarted.Redeliver(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(delivered) != 1 {
		t.Fatalf("delivered %v", delivered)
	}
	for id, text := range delivered {
		if id != "question:"+pending.QuestionID || !strings.Contains(text, pending.QuestionID) || !strings.Contains(text, "Saturday") {
			t.Fatalf("delivered %s %q", id, text)
		}
	}
	if len(restarted.Pending(chat)) != 0 {
		t.Fatal("an answered question is still pending")
	}
	// Stopping the turn withdraws a question that nobody answered.
	if _, err := restarted.Ask(chat, "run-2", "Shall I pay now?", nil); err != nil {
		t.Fatal(err)
	}
	conversations := &hostConversations{questions: restarted}
	conversations.turnEnded(chat, []sessionformat.Event{{Type: "turn/end", Data: json.RawMessage(`{"turn":3,"reason":{"kind":"aborted","reason":{"kind":"user"}}}`)}})
	if len(restarted.Pending(chat)) != 0 {
		t.Fatal("a stopped turn left its question")
	}
	if len(events) == 0 || events[0] != "chat.question.asked" {
		t.Fatalf("events %v", events)
	}
}
