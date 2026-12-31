package hostruntime

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/enginebridge"
	"kami/harness/agent"
	sessionformat "kami/harness/session"
	"kami/internal/sessionmeta"
)

// Deliver takes a message into the running turn. The test decides when the CLI reads it.
func (s *steeredSession) Deliver(_ context.Context, in enginebridge.Input) (enginebridge.DeliveryRef, error) {
	if s.engine.refuse {
		return enginebridge.DeliveryRef{}, enginebridge.NewError("engine_unavailable", "not now")
	}
	r := &fakeRun{input: in.Observations[0].Content[0].Text, state: enginebridge.RunState{Admission: "accepted", Context: "pending", Execution: "queued"}, done: make(chan struct{}), events: make(chan enginebridge.LiveEvent, 16)}
	id := uuid.NewString()
	s.mu.Lock()
	s.runs[id] = r
	s.mu.Unlock()
	s.engine.delivered <- id
	return enginebridge.DeliveryRef{Session: s.ref, Handle: id}, nil
}
func (*steeredSession) InspectDelivery(context.Context, enginebridge.DeliveryRef) (enginebridge.DeliveryState, error) {
	return enginebridge.DeliveryState{}, nil
}
func (*steeredSession) CancelDelivery(context.Context, enginebridge.DeliveryRef) error { return nil }

// steeredCLI is a fake CLI that takes messages while it works.
type steeredCLI struct {
	*fakeCLI
	delivered chan string // the runs of such messages
	submitted chan string
	refuse    bool
}
type steeredSession struct {
	*fakeCLISession
	engine *steeredCLI
}

func (c *steeredCLI) CreateAs(ctx context.Context, id string, o enginebridge.SessionOptions) (enginebridge.Session, error) {
	s, err := c.fakeCLI.CreateAs(ctx, id, o)
	if err != nil {
		return nil, err
	}
	return &steeredSession{s.(*fakeCLISession), c}, nil
}
func (c *steeredCLI) Resume(ctx context.Context, ref enginebridge.SessionRef) (enginebridge.Session, error) {
	s, err := c.fakeCLI.Resume(ctx, ref)
	if err != nil {
		return nil, err
	}
	return &steeredSession{s.(*fakeCLISession), c}, nil
}
func (s *steeredSession) Submit(_ context.Context, in enginebridge.Input) (enginebridge.RunRef, error) {
	r := &fakeRun{input: in.Observations[0].Content[0].Text, state: enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "running"}, done: make(chan struct{}), events: make(chan enginebridge.LiveEvent, 16)}
	id := uuid.NewString()
	s.mu.Lock()
	s.runs[id] = r
	s.inputs = append(s.inputs, r.input)
	s.mu.Unlock()
	s.engine.submitted <- id
	return enginebridge.RunRef{Session: s.ref, Handle: id}, nil
}
func (s *steeredSession) Subscribe(_ context.Context, ref enginebridge.RunRef) (enginebridge.Subscription, error) {
	r, err := s.run(ref)
	if err != nil {
		return enginebridge.Subscription{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.state.Terminal() {
		over := make(chan enginebridge.LiveEvent)
		close(over)
		return enginebridge.Subscription{Events: over, Cancel: func() {}}, nil
	}
	return enginebridge.Subscription{Events: r.events, Cancel: func() {}}, nil
}
func (s *steeredSession) Result(ctx context.Context, ref enginebridge.RunRef) (enginebridge.FinalOutput, error) {
	out, err := s.fakeCLISession.Result(ctx, ref)
	if err == nil && s.runs[ref.Handle].turn != "" {
		out.ID = s.runs[ref.Handle].turn
	}
	return out, err
}

type steerTest struct {
	t      *testing.T
	engine *steeredCLI
	state  ConversationState
	chat   string
	loop   *agent.NativeLoop
	live   *sessionformat.LiveSession
	answer chan string
}

func steered(t *testing.T) *steerTest {
	c := &steerTest{t: t, engine: &steeredCLI{fakeCLI: newFakeCLI(), delivered: make(chan string, 8), submitted: make(chan string, 8)},
		state: MetadataState{Store: &sessionmeta.Store{Root: t.TempDir()}}, chat: uuid.NewString(), answer: make(chan string, 1)}
	c.loop, c.live = conversationLoop(t, c.engine, c.state, c.chat)
	return c
}
func (c *steerTest) say(text string) string {
	c.t.Helper()
	id := uuid.NewString()
	message, _ := json.Marshal(map[string]any{"id": id, "role": "user", "source": map[string]string{"kind": "user"}, "content": []map[string]string{{"type": "text", "text": text}}})
	if _, err := c.loop.JoinMessage(c.t.Context(), message); err != nil {
		c.t.Fatal(err)
	}
	return id
}
func (c *steerTest) run() {
	go func() {
		_, answer, err := c.loop.RunNext(c.t.Context())
		if err != nil {
			answer = "failed: " + err.Error()
		}
		c.answer <- answer
	}()
}
func (c *steerTest) next(from <-chan string) string {
	c.t.Helper()
	select {
	case id := <-from:
		return id
	case <-time.After(5 * time.Second):
		c.t.Fatal("nothing came")
		return ""
	}
}
func (c *steerTest) session() *fakeCLISession {
	c.engine.mu.Lock()
	defer c.engine.mu.Unlock()
	for _, s := range c.engine.sessions {
		return s
	}
	return nil
}
func (c *steerTest) change(id string, change func(*fakeRun)) {
	s := c.session()
	s.mu.Lock()
	defer s.mu.Unlock()
	change(s.runs[id])
}

// read is what the engine tells once the CLI has read a message in the turn of another.
func (c *steerTest) read(during, id, said string) {
	c.change(id, func(r *fakeRun) { r.state.Context, r.state.Execution = "applied", "running" })
	c.change(during, func(r *fakeRun) { r.events <- enginebridge.LiveEvent{Type: "joined", Message: id, Text: said} })
}
func (c *steerTest) end(turn, answer string, ids ...string) {
	for _, id := range ids {
		c.change(id, func(r *fakeRun) {
			r.state, r.output, r.turn = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}, answer, turn
			close(r.events)
		})
	}
}

// chatText is the chat as it is stored, in its order.
func (c *steerTest) chatText() string {
	var lines []string
	for _, event := range c.live.DurableEvents() {
		if event.Type != "assistant/message" && event.Type != "user/message" {
			continue
		}
		var data struct {
			Message struct {
				Source  struct{ Kind string }
				Content []struct{ Text string }
			}
			Content []struct{ Text string }
			Source  struct{ Kind string }
		}
		if err := json.Unmarshal(event.Data, &data); err != nil {
			c.t.Fatal(err)
		}
		for _, block := range append(data.Content, data.Message.Content...) {
			if block.Text != "" {
				lines = append(lines, map[string]string{"assistant/message": "Kami", "user/message": "Owner"}[event.Type]+": "+block.Text)
			}
		}
	}
	return strings.Join(lines, "\n")
}
func (c *steerTest) want(chat string, submitted int) {
	c.t.Helper()
	if got := c.chatText(); got != chat {
		c.t.Fatalf("the chat is\n%s\nwant\n%s", got, chat)
	}
	if n := len(c.session().inputs); n != submitted {
		c.t.Fatalf("%d messages started a turn, want %d: %q", n, submitted, c.session().inputs)
	}
	if saved, _, err := c.state.Load(c.chat, "cli:claude/home"); err != nil || saved.Run != "" || len(saved.Steers) > 0 {
		c.t.Fatalf("something is left: %+v %v", saved, err)
	}
}

// What the owner writes while the agent works goes into its turn, and stands in the chat where
// the agent has read it: after what it had said, and before what it says then.
func TestAMessageGoesIntoTheRunningTurn(t *testing.T) {
	c := steered(t)
	c.say("Plan the trip")
	c.run()
	work := c.next(c.engine.submitted)
	c.say("By train")
	train := c.next(c.engine.delivered)
	c.read(work, train, "I look for flights.")
	for until := time.Now().Add(5 * time.Second); !strings.HasSuffix(c.chatText(), "Owner: By train"); time.Sleep(time.Millisecond) {
		if time.Now().After(until) {
			t.Fatalf("the chat is\n%s", c.chatText())
		}
	}
	c.say("And a hotel")
	hotel := c.next(c.engine.delivered)
	c.read(train, hotel, "I look for trains.")
	c.end("turn", "Train and hotel.", work, train, hotel)
	if answer := c.next(c.answer); answer != "Train and hotel." {
		t.Fatalf("the answer is %q", answer)
	}
	c.want("Owner: Plan the trip\nKami: I look for flights.\nOwner: By train\nKami: I look for trains.\nOwner: And a hotel\nKami: Train and hotel.", 1)
	// The next turn is an ordinary one, without what the agent knows already.
	c.say("Thanks")
	c.run()
	c.end("next", "Welcome.", c.next(c.engine.submitted))
	c.next(c.answer)
	if inputs := c.session().inputs; !strings.HasSuffix(inputs[1], "Thanks") || strings.Contains(inputs[1], "train") || strings.Contains(inputs[1], "hotel") {
		t.Fatalf("the agent got %q", inputs[1])
	}
}

// Two messages at once have one answer, and an agent that said nothing yet leaves no empty one.
func TestTwoMessagesAreReadTogether(t *testing.T) {
	c := steered(t)
	c.say("Plan the trip")
	c.run()
	work := c.next(c.engine.submitted)
	c.say("By train")
	train := c.next(c.engine.delivered)
	c.say("And a hotel")
	hotel := c.next(c.engine.delivered)
	c.read(work, train, "")
	time.Sleep(20 * time.Millisecond)
	c.read(train, hotel, "")
	c.end("turn", "Train and hotel.", work, train, hotel)
	c.next(c.answer)
	c.want("Owner: Plan the trip\nOwner: By train\nOwner: And a hotel\nKami: Train and hotel.", 1)
}

// An agent that does not read it on the way answers it next.
func TestAMessageThatWasNotReadComesNext(t *testing.T) {
	c := steered(t)
	c.say("Plan the trip")
	c.run()
	work := c.next(c.engine.submitted)
	c.say("By train")
	train := c.next(c.engine.delivered)
	c.end("one", "By plane.", work)
	time.Sleep(20 * time.Millisecond)
	c.end("two", "By train.", train)
	c.next(c.answer)
	c.want("Owner: Plan the trip\nKami: By plane.\nOwner: By train\nKami: By train.", 1)
}

// One that cannot take it gets it as an ordinary message after its answer.
func TestAMessageThatDoesNotGetInIsSentAfterwards(t *testing.T) {
	for name, fail := range map[string]func(c *steerTest){
		"refused": func(c *steerTest) { c.engine.refuse = true; c.say("By train") },
		"failed": func(c *steerTest) {
			c.say("By train")
			c.change(c.next(c.engine.delivered), func(r *fakeRun) { r.state.Execution = "failed"; close(r.events) })
		},
	} {
		t.Run(name, func(t *testing.T) {
			c := steered(t)
			c.say("Plan the trip")
			c.run()
			work := c.next(c.engine.submitted)
			fail(c)
			time.Sleep(20 * time.Millisecond)
			c.end("one", "By plane.", work)
			c.end("two", "By train.", c.next(c.engine.submitted))
			c.next(c.answer)
			c.want("Owner: Plan the trip\nKami: By plane.\nOwner: By train\nKami: By train.", 2)
		})
	}
}

// The Host was away while the agent read the message and answered.
func TestAMessageReadWhileTheHostWasAway(t *testing.T) {
	c := steered(t)
	c.say("Plan the trip")
	c.run()
	work := c.next(c.engine.submitted)
	c.say("By train")
	train := c.next(c.engine.delivered)
	time.Sleep(20 * time.Millisecond)
	c.change(train, func(r *fakeRun) {
		r.state, r.output, r.turn = enginebridge.RunState{Admission: "accepted", Context: "applied", Execution: "completed", ResultAvailable: true}, "By train.", "one"
		close(r.events)
	})
	c.end("one", "By train.", work)
	c.next(c.answer)
	c.want("Owner: Plan the trip\nOwner: By train\nKami: By train.", 1)
}

// A stop ends the turn with all that went into it. A message that was not read stays.
func TestAStopWithAMessageOnItsWay(t *testing.T) {
	c := steered(t)
	c.say("Plan the trip")
	ctx, cancel := context.WithCancelCause(t.Context())
	done := make(chan struct{})
	go func() { _, _, _ = c.loop.RunNext(ctx); close(done) }()
	work := c.next(c.engine.submitted)
	c.say("By train")
	train := c.next(c.engine.delivered)
	time.Sleep(20 * time.Millisecond)
	cancel(agent.ErrNativeUserCancellation)
	<-done
	for _, id := range []string{work, train} {
		c.change(id, func(r *fakeRun) {
			if r.state.Execution != "cancelled" {
				t.Fatalf("a run is still %s", r.state.Execution)
			}
		})
	}
	c.run()
	c.end("two", "By train.", c.next(c.engine.submitted))
	c.next(c.answer)
	c.want("Owner: Plan the trip\nOwner: By train\nKami: By train.", 2)
}
