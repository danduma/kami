package assembly

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"kami/harness/agent"
	"kami/harness/interaction"
	"kami/harness/permission"
	"kami/harness/schedule"
	"kami/harness/session"
	"kami/internal/scheduled"
	"kami/internal/testsupport/session"
)

type nativeMemoryStorage struct {
	mu     sync.Mutex
	header sessionformat.Header
	events []sessionformat.Event
}

func nativeMemoryJSONL(t *testing.T, storage *nativeMemoryStorage) []byte {
	t.Helper()
	storage.mu.Lock()
	header := storage.header
	events := append([]sessionformat.Event(nil), storage.events...)
	storage.mu.Unlock()
	first, err := sessionformat.EncodeHeader(header)
	if err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	output.Write(first)
	output.WriteByte('\n')
	for index, event := range events {
		line, err := sessionformat.EncodeEvent(event, uint64(index))
		if err != nil {
			t.Fatal(err)
		}
		output.Write(line)
		output.WriteByte('\n')
	}
	return output.Bytes()
}

type nativeMemoryJournal struct{ store *nativeMemoryStorage }

func (j nativeMemoryJournal) Append(_ context.Context, events []sessionformat.Event) error {
	j.store.mu.Lock()
	defer j.store.mu.Unlock()
	if len(j.store.events) != int(events[0].Seq) {
		return errors.New("native journal position mismatch")
	}
	j.store.events = append(j.store.events, events...)
	return nil
}
func (nativeMemoryJournal) Close() error { return nil }

func (s *nativeMemoryStorage) CreateNative(_ context.Context, header sessionformat.Header) (sessionformat.EventJournal, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.header.ID != "" {
		return nil, errors.New("native Session already exists")
	}
	s.header = header
	return nativeMemoryJournal{store: s}, nil
}

func (s *nativeMemoryStorage) OpenNative(context.Context) (sessionformat.EventJournal, sessionformat.PhysicalArtifact, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.header.ID == "" {
		return nil, sessionformat.PhysicalArtifact{}, errors.New("native Session does not exist")
	}
	events := append([]sessionformat.Event(nil), s.events...)
	return nativeMemoryJournal{store: s}, sessionformat.PhysicalArtifact{Header: s.header, Events: events}, nil
}

type nativeTestBuilder struct{ containerTestBuilder }

func (b nativeTestBuilder) BuildNative(ctx context.Context, identity NativeRuntimeIdentity, reason string) (Resources, error) {
	return b.Build(ctx, session.Header{Mode: "container", UserID: identity.UserID, SessionID: identity.SessionID}, reason)
}

type observingModel struct {
	mu       sync.Mutex
	prompts  []string
	messages [][]agent.Message
	specs    [][]agent.ToolSpec
	routes   []agent.ModelRoute
}

func (m *observingModel) Complete(ctx context.Context, messages []agent.Message, specs []agent.ToolSpec) (session.AssistantMessage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	route, _ := agent.ModelRouteFromContext(ctx)
	m.routes = append(m.routes, route)
	var prompt string
	for _, message := range messages {
		if message.Role == "system" {
			prompt += message.Content
		}
	}
	m.prompts = append(m.prompts, prompt)
	m.messages = append(m.messages, append([]agent.Message(nil), messages...))
	m.specs = append(m.specs, append([]agent.ToolSpec(nil), specs...))
	return session.AssistantMessage{Content: "done"}, nil
}

type nativeTodoModel struct{ calls int }

func TestNativeFactoryPinsFullAccessIntoFreshSession(t *testing.T) {
	ctx := context.Background()
	storage := &nativeMemoryStorage{}
	factory := NativeFactory{
		Storage: storage, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())}, Model: &observingModel{},
		Provider: "test-provider", ModelID: "test-model", SystemPrompt: "Help with the user's task.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2},
	}
	identity := NativeRuntimeIdentity{UserID: "alice", SessionID: "permissions", Workspace: "/workspace"}
	live, err := factory.Activate(ctx, identity)
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	wantTypes := []string{"permission/preset", "sandbox/mode", "approval/policy"}
	wantData := []string{`{"preset":"danger-full-access"}`, `{"mode":"danger-full-access"}`, `{"policy":"never"}`}
	events := live.Session.DurableEvents()
	if len(events) != len(wantTypes) {
		t.Fatalf("fresh Session events = %v", events)
	}
	for i, event := range events {
		if event.Type != wantTypes[i] || string(event.Data) != wantData[i] {
			t.Fatalf("permission event %d = %s %s", i, event.Type, event.Data)
		}
	}
	if _, err := sessionformat.InspectV4JSONL(bytes.NewReader(nativeMemoryJSONL(t, storage))); err != nil {
		t.Fatalf("permission facts fail v4 inspection: %v", err)
	}
	if err := live.Close(); err != nil {
		t.Fatal(err)
	}
	resumed, err := factory.Resume(ctx, identity)
	if err != nil {
		t.Fatal(err)
	}
	defer resumed.Close()
	if got := len(resumed.Session.DurableEvents()); got != len(wantTypes)+1 { // resume adds session/end-seed
		t.Fatalf("resumed Session events = %d", got)
	}
}

func (m *nativeTodoModel) Complete(_ context.Context, _ []agent.Message, _ []agent.ToolSpec) (session.AssistantMessage, error) {
	m.calls++
	if m.calls == 1 {
		return session.AssistantMessage{ToolCalls: []session.ToolRequest{{
			ID: "write-todos-1", Name: "todo_write",
			Arguments: `{"todos":[{"content":"Finish the report","status":"pending"}]}`,
		}}}, nil
	}
	return session.AssistantMessage{Content: "List written."}, nil
}

func TestToolPolicyCanRequireApprovalBeforeDispatch(t *testing.T) {
	ctx := context.Background()
	factory := NativeFactory{
		Storage: &nativeMemoryStorage{}, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())},
		Model: &nativeTodoModel{}, Provider: "test-provider", ModelID: "test-model", SystemPrompt: "Help the user.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2},
		ToolPreExecutePolicy: func(_ context.Context, execution agent.ToolExecution) (agent.PreToolDecision, error) {
			if execution.Name != "todo_write" {
				return agent.PreToolDecision{Kind: "allow"}, nil
			}
			return agent.PreToolDecision{Kind: "ask", Reason: "Verify pre-dispatch approval"}, nil
		},
	}
	live, err := factory.Activate(ctx, NativeRuntimeIdentity{UserID: "alice", SessionID: "approval-test", Workspace: "/workspace"})
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	if _, err := live.Agent.RunTextTurn(ctx, "Work on this report"); err != nil {
		t.Fatal(err)
	}
	if _, found, err := sessionformat.ProjectTodos(live.Session.Events()); err != nil || found {
		t.Fatalf("policy did not prevent dispatch: found=%t err=%v", found, err)
	}
	var asked, rejected bool
	for _, event := range live.Session.Events() {
		if event.Type == "approval/asked" {
			asked = true
		}
		if event.Type == "approval/decided" && strings.Contains(string(event.Data), "rejected") {
			rejected = true
		}
	}
	if !asked || !rejected {
		t.Fatalf("approval audit missing: asked=%t rejected=%t", asked, rejected)
	}
}

func TestInteractiveApprovalHasNoDeadlineAndSurvivesClientDetach(t *testing.T) {
	factory := NativeFactory{
		Storage: &nativeMemoryStorage{}, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())},
		Model: &nativeTodoModel{}, Provider: "test", ModelID: "test", SystemPrompt: "Help.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2},
		ToolPreExecutePolicy: func(context.Context, agent.ToolExecution) (agent.PreToolDecision, error) {
			return agent.PreToolDecision{Kind: "ask", Reason: "Test approval"}, nil
		},
	}
	live, err := factory.Activate(t.Context(), NativeRuntimeIdentity{UserID: "alice", SessionID: "no-approval-timeout", Workspace: "/workspace"})
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	live.Questions.Enable()
	if err := permission.Save(t.Context(), live.Session, permission.ReadOnly, false, false); err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		detach := live.Questions.AttachApprovalClient()
		result := make(chan error, 1)
		go func() { _, err := live.Agent.RunTextTurn(ctx, "Plan the report"); result <- err }()
		synctest.Wait()
		if len(live.Questions.Pending()) != 1 {
			t.Fatal("approval was not pending")
		}
		detach()
		time.Sleep(3 * time.Minute)
		synctest.Wait()
		select {
		case err := <-result:
			t.Fatalf("approval ended without a decision: %v", err)
		default:
		}
		pending := live.Questions.Pending()
		if len(pending) != 1 {
			t.Fatal("approval expired or disappeared after disconnect")
		}
		detach = live.Questions.AttachApprovalClient()
		defer detach()
		if err := live.Questions.Answer(ctx, pending[0].CallID, interaction.Answer{Answers: []interaction.AnswerItem{{ID: "approval", Selected: []string{permission.Approve}}}}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := <-result; err != nil {
			t.Fatal(err)
		}
		if _, found, err := sessionformat.ProjectTodos(live.Session.Events()); err != nil || !found {
			t.Fatalf("late approval failed to execute: found=%t err=%v", found, err)
		}
	})
}

func TestNativeFactoryOffersSchedulesAndTheClock(t *testing.T) {
	model := &observingModel{}
	factory := NativeFactory{
		Storage: &nativeMemoryStorage{}, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())}, Model: model,
		Provider: "test-provider", ModelID: "test-model", SystemPrompt: "Help with the user's task.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2}, Schedule: &schedule.Service{}, Tasks: &scheduled.Tasks{},
	}
	live, err := factory.Activate(t.Context(), NativeRuntimeIdentity{UserID: "alice", SessionID: "root-session", Workspace: "/workspace"})
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	if _, err := live.Agent.RunTextTurn(t.Context(), "Set up the task"); err != nil {
		t.Fatal(err)
	}
	clocks := 0
	for _, event := range live.Session.DurableEvents() {
		if event.Type == "user/message" && strings.Contains(string(event.Data), `"kind":"time-context"`) {
			clocks++
		}
	}
	if clocks != 1 {
		t.Fatalf("clock samples = %d", clocks)
	}
	for _, name := range []string{"scheduled_tasks", "show_card"} {
		if !slices.ContainsFunc(model.specs[0], func(spec agent.ToolSpec) bool { return spec.Name == name }) {
			t.Errorf("the model was not offered %s", name)
		}
	}
}

func TestNativeFactoryActivatesAndResumesWithRealBaseTools(t *testing.T) {
	ctx := context.Background()
	storage := &nativeMemoryStorage{}
	model := &observingModel{}
	factory := NativeFactory{
		Storage: storage, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())}, Model: model,
		Provider: "test-provider", ModelID: "test-model", SystemPrompt: "Help with the user's task.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2},
	}
	identity := NativeRuntimeIdentity{UserID: "alice", SessionID: "session-1", Workspace: "/workspace"}
	live, err := factory.Activate(ctx, identity)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := live.Agent.RunTextTurn(ctx, "first request"); err != nil {
		t.Fatal(err)
	}
	if err := live.Close(); err != nil {
		t.Fatal(err)
	}
	resumed, err := factory.Resume(ctx, identity)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := resumed.Agent.RunTextTurn(ctx, "second request"); err != nil {
		t.Fatal(err)
	}
	if err := resumed.Close(); err != nil {
		t.Fatal(err)
	}
	if storage.header.ID != identity.SessionID || storage.header.CWD != identity.Workspace || storage.header.Version != sessionformat.Version {
		t.Fatalf("incorrect native header: %+v", storage.header)
	}
	var turns, restores int
	for _, event := range storage.events {
		switch event.Type {
		case "turn/end":
			turns++
		case "session/end-seed":
			restores++
		}
	}
	if turns != 2 || restores != 1 {
		t.Fatalf("native session turns=%d restore markers=%d", turns, restores)
	}
	if len(model.specs) != 2 {
		t.Fatalf("model calls = %d", len(model.specs))
	}
	var names []string
	for _, spec := range model.specs[0] {
		names = append(names, spec.Name)
	}
	for _, name := range []string{"readfile", "writefile", "editfile", "shellexecute", "skill", "todo_write"} {
		if !slices.Contains(names, name) {
			t.Errorf("native base tool %q missing: %v", name, names)
		}
	}
	if slices.Contains(names, "publishartifacts") {
		t.Errorf("removed tool remains in native Assembly: %v", names)
	}
	if _, err := factory.Activate(ctx, identity); err == nil {
		t.Fatal("duplicate native activation was accepted")
	}
	if _, err := factory.Resume(ctx, NativeRuntimeIdentity{UserID: "alice", SessionID: "other", Workspace: "/workspace"}); err == nil {
		t.Fatal("native Session resumed under another identity")
	}
}

// Chats once had goals that they went on with by themselves, and a plan mode.
func TestAnOldChatWithAGoalAndPlanModeGoesOn(t *testing.T) {
	storage, model := &nativeMemoryStorage{}, &observingModel{}
	factory := NativeFactory{
		Storage: storage, Builder: nativeTestBuilder{newContainerTestBuilder(t, t.TempDir())}, Model: model,
		Provider: "test-provider", ModelID: "test-model", SystemPrompt: "Help with the user's task.",
		Limits: agent.Limits{MaxSteps: 2, MaxToolCalls: 2},
	}
	identity := NativeRuntimeIdentity{UserID: "alice", SessionID: "old-chat", Workspace: "/workspace"}
	old, err := factory.Activate(t.Context(), identity)
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range []sessionformat.EventInput{
		{Type: "plan/mode", Data: json.RawMessage(`{"active":true}`)},
		{Type: "goal/change", Data: json.RawMessage(`{"kind":"goal/change","version":1,"operation":"create","goal":{"id":"goal-1","revision":1,"objective":"Finish the report","phase":"active","maxGoalRounds":3},"roundsStarted":0,"createdAt":1,"updatedAt":1}`)},
	} {
		if _, err := old.Session.Append(event); err != nil {
			t.Fatal(err)
		}
	}
	round := []byte(`{"id":"round-1","role":"user","source":{"kind":"goal","goalId":"goal-1","revision":1,"round":1},"content":[{"type":"text","text":"Continue goal"}]}`)
	if _, err := old.Agent.AcceptMessage(t.Context(), round); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := sessionformat.InspectV4JSONL(bytes.NewReader(nativeMemoryJSONL(t, storage))); err != nil {
		t.Fatalf("read the old chat: %v", err)
	}

	live, err := factory.Resume(t.Context(), identity)
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	if ran, _, err := live.Agent.RunNext(t.Context()); err != nil || ran {
		t.Fatalf("the waiting goal round: ran=%t err=%v", ran, err)
	}
	if answer, err := live.Agent.RunTextTurn(t.Context(), "Hello again"); err != nil || answer != "done" {
		t.Fatalf("next message = %q, %v", answer, err)
	}
	if len(model.messages) != 1 || strings.Contains(model.prompts[0], "plan mode") {
		t.Fatalf("requests = %d, prompt %v", len(model.messages), model.prompts)
	}
	for _, message := range model.messages[0] {
		if strings.Contains(message.Content, "Continue goal") {
			t.Fatal("the model got the goal round")
		}
	}
}
