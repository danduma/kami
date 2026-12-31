package hostruntime

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/enginebridge"
	"kami/harness/agent"
	sessionformat "kami/harness/session"
	"kami/internal/sessionmeta"
)

// fakeCLI is a CLI engine with scripted answers. It records what each session was sent.
type fakeCLI struct {
	mu       sync.Mutex
	sessions map[string]*fakeCLISession
	answer   func(input string) (string, *enginebridge.Error)
	hold     chan struct{} // when set, a turn waits for it or for Cancel
	creates  int
	quiet    int // so many turns only use a tool and say nothing
}

func newFakeCLI() *fakeCLI {
	return &fakeCLI{sessions: map[string]*fakeCLISession{}, answer: func(input string) (string, *enginebridge.Error) {
		return "answer to: " + lastLine(input), nil
	}}
}

func lastLine(text string) string {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	return lines[len(lines)-1]
}

func (f *fakeCLI) CreateAs(_ context.Context, id string, o enginebridge.SessionOptions) (enginebridge.Session, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.sessions[id] != nil {
		return nil, enginebridge.NewError("invalid_input", "exists")
	}
	f.creates++
	s := &fakeCLISession{engine: f, ref: enginebridge.SessionRef{Version: enginebridge.Version, EngineRef: "cli", Handle: id}, options: o, runs: map[string]*fakeRun{}}
	f.sessions[id] = s
	return s, nil
}

func (f *fakeCLI) Resume(_ context.Context, ref enginebridge.SessionRef) (enginebridge.Session, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s := f.sessions[ref.Handle]; s != nil {
		return s, nil
	}
	return nil, enginebridge.NewError("session_unavailable", "missing")
}

type fakeRun struct {
	input  string
	state  enginebridge.RunState
	output string
	turn   string // shared by the runs of one turn
	done   chan struct{}
	events chan enginebridge.LiveEvent
}

type fakeCLISession struct {
	engine  *fakeCLI
	ref     enginebridge.SessionRef
	options enginebridge.SessionOptions
	mu      sync.Mutex
	runs    map[string]*fakeRun
	inputs  []string
}

func (s *fakeCLISession) Ref() enginebridge.SessionRef { return s.ref }
func (s *fakeCLISession) UpdateContext(context.Context, enginebridge.SessionContext) error {
	return nil
}
func (s *fakeCLISession) PendingInteractions(context.Context, enginebridge.RunRef) ([]enginebridge.Interaction, error) {
	return nil, nil
}
func (s *fakeCLISession) Answer(context.Context, enginebridge.RunRef, enginebridge.InteractionAnswer) error {
	return nil
}

func (s *fakeCLISession) Submit(_ context.Context, in enginebridge.Input) (enginebridge.RunRef, error) {
	text := in.Observations[0].Content[0].Text
	r := &fakeRun{input: text, state: enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "running"}, done: make(chan struct{}), events: make(chan enginebridge.LiveEvent, 16)}
	id := uuid.NewString()
	s.mu.Lock()
	s.runs[id] = r
	s.inputs = append(s.inputs, text)
	s.mu.Unlock()
	events, hold := r.events, s.engine.hold // A test may set others for a later start.
	quiet := s.engine.quiet > 0
	if quiet {
		s.engine.quiet--
	}
	go func() {
		events <- enginebridge.LiveEvent{Type: "tool.started", Label: "Bash", Text: "ls"}
		if quiet {
			s.mu.Lock()
			r.state = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}
			s.mu.Unlock()
			close(events)
			return
		}
		events <- enginebridge.LiveEvent{Type: "text.delta", Text: "answer "}
		if hold != nil {
			select {
			case <-hold:
			case <-r.done:
				close(events)
				return
			}
		}
		answer, failure := s.engine.answer(text)
		s.mu.Lock()
		if failure != nil {
			r.state = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "failed", Failure: failure}
		} else {
			r.state = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}
			r.output = answer
		}
		s.mu.Unlock()
		close(events)
	}()
	return enginebridge.RunRef{Session: s.ref, Handle: id}, nil
}

func (s *fakeCLISession) run(ref enginebridge.RunRef) (*fakeRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.runs[ref.Handle]
	if r == nil {
		return nil, enginebridge.NewError("not_found", "no run")
	}
	return r, nil
}

func (s *fakeCLISession) Inspect(_ context.Context, ref enginebridge.RunRef) (enginebridge.RunState, error) {
	r, err := s.run(ref)
	if err != nil {
		return enginebridge.RunState{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return r.state, nil
}

func (s *fakeCLISession) Result(_ context.Context, ref enginebridge.RunRef) (enginebridge.FinalOutput, error) {
	r, err := s.run(ref)
	if err != nil {
		return enginebridge.FinalOutput{}, err
	}
	return enginebridge.FinalOutput{ID: ref.Handle, Content: []enginebridge.ContentBlock{{Type: "text", Text: r.output}}}, nil
}

func (s *fakeCLISession) Subscribe(_ context.Context, ref enginebridge.RunRef) (enginebridge.Subscription, error) {
	r, err := s.run(ref)
	if err != nil {
		return enginebridge.Subscription{}, err
	}
	return enginebridge.Subscription{Events: r.events, Cancel: func() {}}, nil
}

func (s *fakeCLISession) Cancel(_ context.Context, ref enginebridge.RunRef) error {
	r, err := s.run(ref)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !r.state.Terminal() {
		r.state.Execution = "cancelled"
		close(r.done)
	}
	return nil
}

type memoryJournal struct{ events []sessionformat.Event }

func (j *memoryJournal) Append(_ context.Context, events []sessionformat.Event) error {
	j.events = append(j.events, events...)
	return nil
}
func (*memoryJournal) Close() error { return nil }

// conversationLoop is a chat whose only model is a CLI: no native credentials exist.
func conversationLoop(t *testing.T, engine ConversationEngine, state ConversationState, chat string) (*agent.NativeLoop, *sessionformat.LiveSession) {
	t.Helper()
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: chat, CreatedAt: 1}, &memoryJournal{})
	if err != nil {
		t.Fatal(err)
	}
	model := &CLIConversation{Chat: chat, Route: "cli:claude/home", Engine: engine, State: state,
		Options: func(context.Context) (enginebridge.SessionOptions, error) {
			return enginebridge.SessionOptions{Scope: "personal", Agent: enginebridge.AgentChoice{CLI: "claude", Account: "home"}}, nil
		}}
	loop, err := agent.NewNativeLoop(live, model, "cli", "claude/home", "You are Kami.", nil, 8, 8)
	if err != nil {
		t.Fatal(err)
	}
	return loop, live
}

// An agent reports, and the chat has nothing to say yet: nothing stands in it. When the owner
// asked, the same silence is asked about once more.
func TestAQuietTurnOfACLILeavesNoMessage(t *testing.T) {
	engine := newFakeCLI()
	loop, live := conversationLoop(t, engine, MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}, uuid.NewString())
	ctx := context.Background()
	engine.quiet = 1
	report := `{"id":"` + uuid.NewString() + `","role":"user","source":{"kind":"agent-message"},"content":[{"type":"text","text":"One of three searches is done."}]}`
	if _, err := loop.AcceptMessage(ctx, []byte(report)); err != nil {
		t.Fatal(err)
	}
	if ran, answer, err := loop.RunNext(ctx); !ran || answer != "" || err != nil {
		t.Fatalf("quiet turn: %v %q %v", ran, answer, err)
	}
	inputs := func() (n int) {
		for _, s := range engine.sessions {
			n += len(s.inputs)
		}
		return n
	}
	if inputs() != 1 {
		t.Fatalf("the agent was asked %d times", inputs())
	}
	for _, event := range live.DurableEvents() {
		if event.Type == "assistant/message" && !strings.Contains(string(event.Data), `"content":[]`) {
			t.Fatalf("something stands in the chat: %s", event.Data)
		}
	}
	engine.quiet = 1
	if answer, err := loop.RunTextTurn(ctx, "Any news?"); err != nil || !strings.HasPrefix(answer, "answer to:") || inputs() != 3 {
		t.Fatalf("the owner got %q %v after %d inputs", answer, err, inputs())
	}
}

func TestConversationRunsChatTurnsOnACLIWithoutNativeCredentials(t *testing.T) {
	engine := newFakeCLI()
	state := MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}
	chat := uuid.NewString()
	loop, live := conversationLoop(t, engine, state, chat)
	ctx := context.Background()
	first, err := loop.RunTextTurn(ctx, "What is on my calendar?")
	if err != nil || first != "answer to: What is on my calendar?" {
		t.Fatalf("first turn %q %v", first, err)
	}
	second, err := loop.RunTextTurn(ctx, "And tomorrow?")
	if err != nil || second != "answer to: And tomorrow?" {
		t.Fatalf("second turn %q %v", second, err)
	}
	if engine.creates != 1 {
		t.Fatalf("%d sessions were made for one chat", engine.creates)
	}
	var session *fakeCLISession
	for _, s := range engine.sessions {
		session = s
	}
	if !strings.HasPrefix(session.options.Context.Text, ChatHarnessNote) || !strings.Contains(session.options.Context.Text, "You are Kami.") {
		t.Fatalf("standing instructions %q", session.options.Context.Text)
	}
	// The second turn carries only the new message, not the history again.
	if len(session.inputs) != 2 || strings.Contains(session.inputs[1], "calendar") {
		t.Fatalf("inputs %q", session.inputs)
	}
	// One ordered transcript, with each answer committed once.
	var answers []string
	for _, event := range live.DurableEvents() {
		if event.Type == "assistant/message" {
			answers = append(answers, string(event.Data))
		}
	}
	if len(answers) != 2 || !strings.Contains(answers[0], "calendar") || !strings.Contains(answers[1], "tomorrow") {
		t.Fatalf("answers %q", answers)
	}
	saved, found, err := state.Load(chat, "cli:claude/home")
	if err != nil || !found || saved.Run != "" || saved.Synced == 0 || saved.Session.Handle != session.ref.Handle {
		t.Fatalf("state %+v %v %v", saved, found, err)
	}
}

func TestConversationStopCancelsTheCLITurn(t *testing.T) {
	engine := newFakeCLI()
	engine.hold = make(chan struct{})
	state := MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}
	chat := uuid.NewString()
	loop, _ := conversationLoop(t, engine, state, chat)
	ctx, cancel := context.WithCancelCause(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := loop.RunTextTurn(ctx, "Plan a trip")
		done <- err
	}()
	deadline := time.After(5 * time.Second)
	for {
		engine.mu.Lock()
		started := len(engine.sessions) == 1
		engine.mu.Unlock()
		if started {
			break
		}
		select {
		case <-deadline:
			t.Fatal("the turn never reached the CLI")
		case <-time.After(5 * time.Millisecond):
		}
	}
	time.Sleep(20 * time.Millisecond)
	cancel(agent.ErrNativeUserCancellation)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("stop did not end the turn")
	}
	for _, s := range engine.sessions {
		for _, r := range s.runs {
			if r.state.Execution != "cancelled" {
				t.Fatalf("the CLI run is %s", r.state.Execution)
			}
		}
	}
	saved, _, _ := state.Load(chat, "cli:claude/home")
	if saved.Run != "" {
		t.Fatal("a stopped run stayed pending")
	}
}

func TestConversationFollowsAPendingRunAfterARestart(t *testing.T) {
	engine := newFakeCLI()
	state := MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}
	chat := uuid.NewString()
	model := &CLIConversation{Chat: chat, Route: "cli:claude/home", Engine: engine, State: state,
		Options: func(context.Context) (enginebridge.SessionOptions, error) {
			return enginebridge.SessionOptions{Scope: "personal"}, nil
		}}
	messages := []agent.Message{{Role: "system", Content: "You are Kami."}, {Role: "user", Content: "Book it", SourceSeq: 3}}
	sink := func(agent.ModelStreamChunk) error { return nil }
	// The Host submitted the turn and stopped before the answer was in the chat.
	engine.hold = make(chan struct{})
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(30 * time.Millisecond); cancel() }()
	_, _ = model.StreamChunks(ctx, messages, nil, sink)
	saved, _, _ := state.Load(chat, model.Route)
	// Make the state look as it does after a crash in the middle of the turn.
	var session *fakeCLISession
	for _, s := range engine.sessions {
		session = s
	}
	session.mu.Lock()
	for id, r := range session.runs {
		r.state = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}
		r.output = "booked once"
		saved.Run = id
	}
	session.mu.Unlock()
	saved.Through = 3
	if err := state.Save(chat, model.Route, saved); err != nil {
		t.Fatal(err)
	}
	engine.hold = nil
	restarted := &CLIConversation{Chat: chat, Route: model.Route, Engine: engine, State: state, Options: model.Options}
	for _, r := range session.runs {
		r.events = make(chan enginebridge.LiveEvent)
		close(r.events)
	}
	answer, err := restarted.StreamChunks(context.Background(), messages, nil, sink)
	if err != nil || answer.Content != "booked once" {
		t.Fatalf("after restart %q %v", answer.Content, err)
	}
	if len(session.inputs) != 1 {
		t.Fatalf("the turn was sent %d times", len(session.inputs))
	}
}

func TestConversationHandsOverHistoryToAFreshSession(t *testing.T) {
	engine := newFakeCLI()
	state := MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}
	chat := uuid.NewString()
	model := &CLIConversation{Chat: chat, Route: "cli:codex/work", Engine: engine, State: state,
		Options: func(context.Context) (enginebridge.SessionOptions, error) {
			return enginebridge.SessionOptions{Scope: "personal"}, nil
		}}
	messages := []agent.Message{{Role: "system", Content: "You are Kami."},
		{Role: "user", Content: "List three trains", SourceSeq: 2}, {Role: "assistant", Content: "1. Nightjet 2. Caledonian 3. Lunea", SourceSeq: 5},
		{Role: "user", Content: "Tell me about the second", SourceSeq: 7}}
	if _, err := model.StreamChunks(context.Background(), messages, nil, func(agent.ModelStreamChunk) error { return nil }); err != nil {
		t.Fatal(err)
	}
	var sent string
	for _, s := range engine.sessions {
		sent = s.inputs[0]
	}
	if !strings.Contains(sent, "Caledonian") || !strings.HasSuffix(sent, "Tell me about the second") {
		t.Fatalf("handoff input %q", sent)
	}
	// A failure of the CLI reaches the loop with its code, for recovery.
	engine.answer = func(string) (string, *enginebridge.Error) {
		return "", &enginebridge.Error{Code: "quota_exceeded", Message: "used up"}
	}
	messages = append(messages, agent.Message{Role: "assistant", Content: "It runs to Inverness.", SourceSeq: 9}, agent.Message{Role: "user", Content: "Book it", SourceSeq: 11})
	_, err := model.StreamChunks(context.Background(), messages, nil, func(agent.ModelStreamChunk) error { return nil })
	if enginebridge.Code(err) != "quota_exceeded" {
		t.Fatalf("failure %v", err)
	}
	if _, err := model.Complete(context.Background(), messages, nil); !errors.Is(err, ErrAuxiliaryCall) {
		t.Fatalf("an auxiliary call reached the CLI: %v", err)
	}
}

// The answer of a run is the last message of the agent. The live text must be that message too when the run ends, or the
// answer would be taken out of the chat and written again.
func TestLiveTextIsTheAgentsLatestMessage(t *testing.T) {
	shown := ""
	blocks := &chunkBlocks{sink: func(chunk agent.ModelStreamChunk) error {
		switch chunk["type"] {
		case "text-delta":
			shown += chunk["text"].(string)
		case "block-end":
			if block := chunk["block"].(agent.ModelStreamChunk); block["type"] == "text" {
				shown = block["text"].(string)
			}
		}
		return nil
	}}
	for _, part := range []struct {
		event enginebridge.LiveEvent
		want  string
	}{
		{enginebridge.LiveEvent{Type: "text.delta", Message: "one", Text: "I will "}, "I will "},
		{enginebridge.LiveEvent{Type: "text.delta", Message: "one", Text: "look."}, "I will look."},
		{enginebridge.LiveEvent{Type: "tool.started", Label: "Bash", Text: "ls"}, "I will look."},
		{enginebridge.LiveEvent{Type: "text.delta", Message: "two", Text: "There are "}, "There are "},
		{enginebridge.LiveEvent{Type: "reasoning.delta", Text: "Of a helper."}, "There are "},
		{enginebridge.LiveEvent{Type: "text.delta", Message: "two", Text: "three trains."}, "There are three trains."},
	} {
		if err := blocks.live(part.event); err != nil {
			t.Fatal(err)
		}
		if shown != part.want {
			t.Fatalf("after %+v the text is %q, want %q", part.event, shown, part.want)
		}
	}
	if err := blocks.finish("There are three trains."); err != nil || shown != "There are three trains." {
		t.Fatalf("at the end the text is %q, %v", shown, err)
	}
}
