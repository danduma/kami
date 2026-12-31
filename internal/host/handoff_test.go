package host

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"kami/enginebridge"
	"kami/harness/agent"
	sessionformat "kami/harness/session"
	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/modeldata"
	"kami/internal/sessionmeta"
)

// scriptedCLIs is a CLI engine whose sessions answer as their CLI would, and record what
// they were sent. It needs no program and no account.
type scriptedCLIs struct {
	mu       sync.Mutex
	sessions map[string]*scriptedCLI
	created  []string // CLI of each new session, in order
	fail     map[string]*enginebridge.Error
}

func (e *scriptedCLIs) CreateAs(_ context.Context, id string, o enginebridge.SessionOptions) (enginebridge.Session, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	s := &scriptedCLI{engine: e, ref: enginebridge.SessionRef{Version: enginebridge.Version, EngineRef: "cli", Handle: id}, options: o, runs: map[string]enginebridge.FinalOutput{}, states: map[string]enginebridge.RunState{}}
	e.sessions[id] = s
	e.created = append(e.created, o.Agent.CLI)
	return s, nil
}

func (e *scriptedCLIs) Resume(_ context.Context, ref enginebridge.SessionRef) (enginebridge.Session, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if s := e.sessions[ref.Handle]; s != nil {
		return s, nil
	}
	return nil, enginebridge.NewError(driver.SessionMissing, "gone")
}

func (e *scriptedCLIs) Choose(_ context.Context, ref enginebridge.SessionRef, c enginebridge.AgentChoice) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.sessions[ref.Handle].options.Agent = c
	return nil
}

type scriptedCLI struct {
	engine  *scriptedCLIs
	ref     enginebridge.SessionRef
	options enginebridge.SessionOptions
	inputs  []string
	runs    map[string]enginebridge.FinalOutput
	states  map[string]enginebridge.RunState
}

func (s *scriptedCLI) Ref() enginebridge.SessionRef                                     { return s.ref }
func (s *scriptedCLI) UpdateContext(context.Context, enginebridge.SessionContext) error { return nil }
func (s *scriptedCLI) PendingInteractions(context.Context, enginebridge.RunRef) ([]enginebridge.Interaction, error) {
	return nil, nil
}
func (s *scriptedCLI) Answer(context.Context, enginebridge.RunRef, enginebridge.InteractionAnswer) error {
	return nil
}
func (s *scriptedCLI) Cancel(context.Context, enginebridge.RunRef) error { return nil }

func (s *scriptedCLI) Submit(_ context.Context, in enginebridge.Input) (enginebridge.RunRef, error) {
	s.engine.mu.Lock()
	defer s.engine.mu.Unlock()
	text := in.Observations[0].Content[0].Text
	s.inputs = append(s.inputs, text)
	id := uuid.NewString()
	if failure := s.engine.fail[s.options.Agent.Account]; failure != nil {
		s.states[id] = enginebridge.RunState{Admission: "accepted", Context: "pending", Execution: "failed", Failure: failure}
		return enginebridge.RunRef{Session: s.ref, Handle: id}, nil
	}
	lines := strings.Split(strings.TrimSpace(text), "\n")
	answer := s.options.Agent.CLI + " answers: " + lines[len(lines)-1]
	if strings.Contains(text, "List three trains") && !strings.Contains(text, "Nightjet") {
		answer = "1. Nightjet 2. Caledonian Sleeper 3. Lunea"
	}
	s.runs[id] = enginebridge.FinalOutput{ID: id, Content: []enginebridge.ContentBlock{{Type: "text", Text: answer}}}
	s.states[id] = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}
	return enginebridge.RunRef{Session: s.ref, Handle: id}, nil
}

func (s *scriptedCLI) Inspect(_ context.Context, ref enginebridge.RunRef) (enginebridge.RunState, error) {
	s.engine.mu.Lock()
	defer s.engine.mu.Unlock()
	return s.states[ref.Handle], nil
}

func (s *scriptedCLI) Result(_ context.Context, ref enginebridge.RunRef) (enginebridge.FinalOutput, error) {
	s.engine.mu.Lock()
	defer s.engine.mu.Unlock()
	return s.runs[ref.Handle], nil
}

func (s *scriptedCLI) Subscribe(context.Context, enginebridge.RunRef) (enginebridge.Subscription, error) {
	events := make(chan enginebridge.LiveEvent)
	close(events)
	return enginebridge.Subscription{Events: events, Cancel: func() {}}, nil
}

// nativeEcho is a native model that answers from the whole history it is given.
type nativeEcho struct{ seen []agent.Message }

func (m *nativeEcho) Complete(_ context.Context, messages []agent.Message, _ []agent.ToolSpec) (modeldata.AssistantMessage, error) {
	m.seen = messages
	last := messages[len(messages)-1].Content
	text := "native answers: " + last
	return modeldata.AssistantMessage{Content: text, OutputBlocks: []modeldata.AssistantOutputBlock{{Type: "text", Text: text}}}, nil
}

type handoffChat struct {
	t        *testing.T
	settings *accountsettings.Store
	convs    *hostConversations
	engine   *scriptedCLIs
	native   *nativeEcho
	loop     *agent.NativeLoop
	chat     string
}

func newHandoffChat(t *testing.T) *handoffChat {
	t.Helper()
	settings, _ := hostTestAccount(t)
	metadata := &sessionmeta.Store{Root: t.TempDir()}
	h := &handoffChat{t: t, settings: settings, engine: &scriptedCLIs{sessions: map[string]*scriptedCLI{}, fail: map[string]*enginebridge.Error{}}, native: &nativeEcho{}, chat: uuid.NewString()}
	h.convs = newHostConversations(settings, metadata, func() *hostCLIAgents { return nil }, nil, nil, nil)
	h.convs.engine = h.engine
	h.convs.catalog.cli = func() []cliagents.Choice {
		return cliagents.Choices([]cliagents.AccountStatus{routeAccount(cliagents.Claude, "home", driver.Quota{}), routeAccount(cliagents.Codex, "work", driver.Quota{})}, routeInstalled, false, routesNow)
	}
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: h.chat, CreatedAt: 1}, &memoryJournal{})
	if err != nil {
		t.Fatal(err)
	}
	h.loop, err = agent.NewNativeLoop(live, h.native, "native", "echo", "You are Kami.", nil, 8, 8)
	if err != nil {
		t.Fatal(err)
	}
	h.loop.SetTurnModelResolver(func(context.Context) (agent.TurnModel, error) {
		return h.convs.turnModel(h.chat, func() (agent.TurnModel, error) {
			return agent.TurnModel{Model: h.native, Route: agent.ModelRoute{Provider: "native", Model: "echo"}}, nil
		})
	})
	return h
}

type memoryJournal struct{ events []sessionformat.Event }

func (j *memoryJournal) Append(_ context.Context, events []sessionformat.Event) error {
	j.events = append(j.events, events...)
	return nil
}
func (*memoryJournal) Close() error { return nil }

func (h *handoffChat) use(route accountsettings.Route) {
	h.t.Helper()
	if err := h.settings.SetChatRoute(context.Background(), h.chat, route); err != nil {
		h.t.Fatal(err)
	}
}

func (h *handoffChat) say(text string) string {
	h.t.Helper()
	answer, err := h.loop.RunTextTurn(context.Background(), text)
	if err != nil {
		h.t.Fatalf("%q: %v", text, err)
	}
	return answer
}

func (h *handoffChat) session(cli string) *scriptedCLI {
	for _, s := range h.engine.sessions {
		if s.options.Agent.CLI == cli && !strings.Contains(strings.Join(h.engine.created, ","), "retired:"+s.ref.Handle) {
			return s
		}
	}
	return nil
}

var (
	claudeHome = accountsettings.Route{Engine: accountsettings.CLIEngine, CLI: "claude", Account: "home"}
	codexWork  = accountsettings.Route{Engine: accountsettings.CLIEngine, CLI: "codex", Account: "work"}
)

func TestHandoffClaudeCodexClaudeKeepsOneConversation(t *testing.T) {
	h := newHandoffChat(t)
	h.use(claudeHome)
	if got := h.say("List three trains"); !strings.Contains(got, "Caledonian") {
		t.Fatalf("first answer %q", got)
	}
	h.use(codexWork)
	if got := h.say("Tell me about the second one"); !strings.HasPrefix(got, "codex answers") {
		t.Fatalf("codex did not answer: %q", got)
	}
	codex := h.session("codex")
	if codex == nil || !strings.Contains(codex.inputs[0], "Caledonian Sleeper") || !strings.Contains(codex.inputs[0], "Recent turns") {
		t.Fatalf("codex took over without the list: %q", codex.inputs)
	}
	h.use(claudeHome)
	h.say("Book it for Friday")
	claude := h.session("claude")
	if len(h.engine.created) != 2 || len(claude.inputs) != 2 {
		t.Fatalf("Claude was not resumed: created %v, inputs %q", h.engine.created, claude.inputs)
	}
	back := claude.inputs[1]
	if !strings.Contains(back, "another harness") || !strings.Contains(back, "Tell me about the second one") || strings.Contains(back, "List three trains") {
		t.Fatalf("Claude got %q", back)
	}
	record, _ := h.convs.metadata.Read(h.chat)
	if record.Binding.Active != claudeHome.Key() {
		t.Fatalf("active route %q", record.Binding.Active)
	}
}

func TestAnotherModelOfTheSameAgentTakesEffectInTheSameChat(t *testing.T) {
	h := newHandoffChat(t)
	h.use(codexWork)
	h.say("List three trains")
	for _, want := range []accountsettings.Route{
		{Engine: accountsettings.CLIEngine, CLI: "codex", Account: "work", Model: "default", Effort: "high"},
		{Engine: accountsettings.CLIEngine, CLI: "codex", Account: "work", Model: "default", Effort: "low"},
		codexWork,
	} {
		h.use(want)
		h.say("And the next one?")
		if got := h.session("codex").options.Agent; got.Model != want.Model || got.Effort != want.Effort || got.Account != "work" {
			t.Fatalf("the turn ran with %+v, chosen was %+v", got, want)
		}
	}
	if len(h.engine.created) != 1 {
		t.Fatalf("the chat lost its conversation: %v", h.engine.created)
	}
}

func TestHandoffCLINativeCLI(t *testing.T) {
	h := newHandoffChat(t)
	h.use(claudeHome)
	h.say("List three trains")
	h.use(accountsettings.Route{})
	if got := h.say("Which is the cheapest?"); !strings.HasPrefix(got, "native answers") {
		t.Fatalf("native did not answer: %q", got)
	}
	// The native model reads the whole chat, including what Claude said.
	var history []string
	for _, m := range h.native.seen {
		history = append(history, m.Content)
	}
	if !strings.Contains(strings.Join(history, "\n"), "Caledonian") {
		t.Fatalf("native history %q", history)
	}
	h.use(claudeHome)
	h.say("Book the cheapest")
	claude := h.session("claude")
	if len(claude.inputs) != 2 || !strings.Contains(claude.inputs[1], "native answers: Which is the cheapest?") {
		t.Fatalf("Claude missed the native turn: %q", claude.inputs)
	}
	// A forgotten fact makes every harness of the chat start again from Kami's history.
	h.convs.invalidate([]string{h.chat}, nil)
	h.say("Thanks")
	if len(h.engine.created) != 2 {
		t.Fatalf("created %v", h.engine.created)
	}
	fresh := h.engine.created[len(h.engine.created)-1]
	if fresh != "claude" {
		t.Fatalf("no fresh Claude session after forgetting: %v", h.engine.created)
	}
}

func TestHandoffMovesATurnWhenTheAccountIsUsedUp(t *testing.T) {
	h := newHandoffChat(t)
	h.use(claudeHome)
	h.say("List three trains")
	h.engine.fail["home"] = &enginebridge.Error{Code: driver.QuotaUsedUp, Message: "used up"}
	if got := h.say("Book the second"); !strings.HasPrefix(got, "codex answers") {
		t.Fatalf("the turn did not move to Codex: %q", got)
	}
	record, _ := h.convs.metadata.Read(h.chat)
	if record.Binding.Active != "cli:codex/work" || !strings.Contains(record.Binding.Reason, "used up") {
		t.Fatalf("binding %+v", record.Binding)
	}
	// The preference stays; the next turn tries Claude first again.
	if got := h.settings.Snapshot().ChatRoute(h.chat); got != claudeHome {
		t.Fatalf("the outage changed the preference to %+v", got)
	}
	delete(h.engine.fail, "home")
	if got := h.say("And a return ticket"); !strings.HasPrefix(got, "claude answers") {
		t.Fatalf("the chat did not return to Claude: %q", got)
	}
}
