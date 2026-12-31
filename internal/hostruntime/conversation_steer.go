package hostruntime

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/internal/sessionmeta"
)

// What the owner writes while a CLI works goes into its running turn at once, instead of
// waiting until all of it is done. The CLI reads it at its next step. There the step of the
// chat ends too: what the CLI had said is kept, then comes the owner's message, and the next
// step follows the same turn from that point. A CLI that does not take a message into its
// turn gets it as the next one, so that nothing is lost and nothing is sent twice.

// steering passes on what comes for one step of the chat. It is nil where that is not possible.
type steering struct {
	c       *CLIConversation
	steers  *agent.Steers
	session enginebridge.Session
	into    enginebridge.BoundarySession
	state   *sessionmeta.EngineState
}

func (c *CLIConversation) steering(ctx context.Context, session enginebridge.Session, state *sessionmeta.EngineState) *steering {
	steers := agent.SteersFromContext(ctx)
	into, can := session.(enginebridge.BoundarySession)
	if steers == nil || !can || c.OneOff { // A one-off session ends with the step.
		return nil
	}
	return &steering{c: c, steers: steers, session: session, into: into, state: state}
}

// changed is closed when another message comes.
func (s *steering) changed() <-chan struct{} {
	if s == nil {
		return nil
	}
	return s.steers.Changed()
}

// arrived passes on what waits in the chat's inbox.
func (s *steering) arrived(ctx context.Context) {
	if s != nil {
		s.pass(ctx, s.steers.Waiting())
	}
}

// pass gives the CLI the messages that it does not have yet.
func (s *steering) pass(ctx context.Context, messages []agent.Message) {
	for _, m := range messages {
		if slices.ContainsFunc(s.state.Steers, func(known sessionmeta.EngineSteer) bool { return known.Message == m.SourceID }) {
			continue
		}
		text, resources := s.c.owned([]agent.Message{m})
		source := fmt.Sprintf("kami-chat:%s:%s", s.c.Chat, m.SourceID)
		delivery, err := s.into.Deliver(ctx, enginebridge.Input{Observations: []enginebridge.Observation{{SourceRef: source, Author: enginebridge.Author{Kind: "user", Label: "Owner"},
			Content: append([]enginebridge.ContentBlock{{Type: "text", Text: text}}, resources...)}}})
		if err != nil {
			slog.Warn("a message did not get into the running turn and comes after it", "chat", s.c.Chat, "error", err)
			continue
		}
		run := enginebridge.RunRef{Session: delivery.Session, Handle: delivery.Handle}
		s.state.Steers = append(s.state.Steers, sessionmeta.EngineSteer{Message: m.SourceID, Run: run.Handle})
		if err := s.c.State.Save(s.c.Chat, s.c.Route, *s.state); err != nil {
			slog.Warn("remember a message in the running turn", "chat", s.c.Chat, "error", err)
		}
		// From now on, so that what the CLI answers before the next step begins is seen.
		if sub, err := s.session.Subscribe(context.WithoutCancel(ctx), run); err == nil {
			s.c.keep(run.Handle, sub)
		}
	}
}

// claimed are the runs of the messages of this step, if the CLI has them already. Those that
// came too late to be passed on are given to the same turn. Without any, the step is an
// ordinary one.
func (s *steering) claimed(ctx context.Context, messages []agent.Message, through uint64) []enginebridge.RunRef {
	if s == nil {
		return nil
	}
	taken := func(id string) bool { return slices.Contains(s.steers.Claimed, id) }
	s.state.Steers = slices.DeleteFunc(s.state.Steers, func(steer sessionmeta.EngineSteer) bool {
		if steer.Through == 0 && !taken(steer.Message) {
			return false // It still waits.
		}
		state, err := s.session.Inspect(ctx, s.run(steer))
		return err != nil || state.Terminal() && state.Context != "applied" // The CLI never read it.
	})
	runs := func() (out []enginebridge.RunRef) {
		for i, steer := range s.state.Steers {
			if steer.Through > 0 || taken(steer.Message) {
				s.state.Steers[i].Through = through
				out = append(out, s.run(steer))
			}
		}
		return out
	}
	if len(runs()) == 0 {
		return nil
	}
	s.pass(ctx, slices.DeleteFunc(slices.Clone(messages), func(m agent.Message) bool { return m.SourceID == "" || !taken(m.SourceID) }))
	return runs()
}

func (s *steering) run(steer sessionmeta.EngineSteer) enginebridge.RunRef {
	return enginebridge.RunRef{Session: s.session.Ref(), Handle: steer.Run}
}

// waiting are the runs of the messages that have no place in the chat yet. One that the owner
// took back is not among them.
func (s *steering) waiting() (out []enginebridge.RunRef) {
	if s == nil {
		return nil
	}
	var inbox []agent.Message
	for _, steer := range s.state.Steers {
		if steer.Through > 0 {
			continue
		}
		if inbox == nil {
			inbox = s.steers.Waiting()
		}
		if slices.ContainsFunc(inbox, func(m agent.Message) bool { return m.SourceID == steer.Message }) {
			out = append(out, s.run(steer))
		}
	}
	return out
}

// joined tells whether a message of this run waits for its place in the chat.
func (s *steering) joined(run string) bool {
	return slices.ContainsFunc(s.waiting(), func(r enginebridge.RunRef) bool { return r.Handle == run })
}

// joins tells whether the CLI has read a waiting message in the turn that runs now.
func (s *steering) joins(ctx context.Context) bool {
	return slices.ContainsFunc(s.waiting(), func(run enginebridge.RunRef) bool {
		state, err := s.session.Inspect(ctx, run)
		return err == nil && state.Context == "applied" && !state.Terminal()
	})
}

// answered tells whether an answer is that to a waiting message too.
func (s *steering) answered(ctx context.Context, output enginebridge.FinalOutput) bool {
	return output.ID != "" && slices.ContainsFunc(s.waiting(), func(run enginebridge.RunRef) bool {
		other, err := s.session.Result(ctx, run)
		return err == nil && other.ID == output.ID
	})
}

// settle ends the step. What the CLI has read is over; what it has not read stays with the
// turn, except after a failure or a stop: then it is a message like any other.
func (s *steering) settle(ctx context.Context, failed bool) {
	if s == nil {
		return
	}
	s.state.Steers = slices.DeleteFunc(s.state.Steers, func(steer sessionmeta.EngineSteer) bool {
		if failed {
			_ = s.session.Cancel(ctx, s.run(steer))
			return true
		}
		state, err := s.session.Inspect(ctx, s.run(steer))
		return steer.Through > 0 && (err != nil || state.Context == "applied" || state.Terminal())
	})
	for handle, sub := range s.c.subscriptions {
		if !slices.ContainsFunc(s.state.Steers, func(steer sessionmeta.EngineSteer) bool { return steer.Run == handle }) {
			sub.Cancel()
			delete(s.c.subscriptions, handle)
		}
	}
}

func (c *CLIConversation) keep(run string, sub enginebridge.Subscription) {
	if c.subscriptions == nil {
		c.subscriptions = map[string]enginebridge.Subscription{}
	}
	c.subscriptions[run] = sub
}

// subscribe goes on with what was seen of a run since its message was passed on.
func (c *CLIConversation) subscribe(ctx context.Context, session enginebridge.Session, run enginebridge.RunRef) (enginebridge.Subscription, error) {
	if sub, kept := c.subscriptions[run.Handle]; kept {
		return sub, nil
	}
	return session.Subscribe(ctx, run)
}

// owned writes messages as the CLI gets them, with their images.
func (c *CLIConversation) owned(messages []agent.Message) (string, []enginebridge.ContentBlock) {
	var text strings.Builder
	var resources []enginebridge.ContentBlock
	for i, m := range messages {
		if i > 0 {
			text.WriteString("\n\n")
		}
		if m.SourceKind != "" && m.SourceKind != "user" {
			text.WriteString("[" + m.SourceKind + ", from Kami] ")
		}
		text.WriteString(messageText(m))
		for _, block := range m.ContentBlocks {
			if block.Type != "image" || c.Resource == nil {
				continue
			}
			if ref, ok := c.Resource(block); ok {
				resources = append(resources, enginebridge.ContentBlock{Type: "resource", Resource: &ref})
			}
		}
	}
	return text.String(), resources
}
