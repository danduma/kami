package agent

import (
	"context"
	"encoding/json"
	"log/slog"

	sessionformat "kami/harness/session"
)

// Steers tells a model what came for its step. A model that runs a whole turn in one call,
// such as a coding agent, passes on what comes while it works instead of leaving it to the end.
type Steers struct {
	// Claimed are the ids of the messages that this step has taken from the inbox.
	Claimed []string
	loop    *NativeLoop
}

type steersKey struct{}

// SteersFromContext returns nil for a call that is not a step of a turn.
func SteersFromContext(ctx context.Context) *Steers {
	steers, _ := ctx.Value(steersKey{}).(*Steers)
	return steers
}

func (a *NativeLoop) withSteers(ctx context.Context, claimed []json.RawMessage) context.Context {
	steers := &Steers{loop: a}
	for _, raw := range claimed {
		var message struct{ ID string }
		if json.Unmarshal(raw, &message) == nil && message.ID != "" {
			steers.Claimed = append(steers.Claimed, message.ID)
		}
	}
	return context.WithValue(ctx, steersKey{}, steers)
}

// Changed is closed when the next message comes. Ask for it before Waiting, so that none is missed.
func (s *Steers) Changed() <-chan struct{} {
	s.loop.mu.Lock()
	defer s.loop.mu.Unlock()
	return s.loop.steered.wait()
}

// Waiting are the messages for the next step of this turn. They stay in the inbox: the step
// that takes them gives them their place in the chat.
func (s *Steers) Waiting() []Message {
	var out []Message
	for _, raw := range s.loop.session.Inbox().NextStep {
		messages, err := nativeSurfaceModelMessages(sessionformat.Surface{Messages: []json.RawMessage{raw}, MessageSeqs: []uint64{0}}, func(string) string { return "" }, s.loop.filePath, nil)
		if err != nil || len(messages) != 1 || messages[0].SourceID == "" {
			slog.Warn("a message for the running turn waits for its next step", "error", err)
			continue
		}
		out = append(out, messages[0])
	}
	return out
}

// signal wakes everyone who waits, once for each call.
type signal struct{ changed chan struct{} }

func (s *signal) wait() <-chan struct{} {
	if s.changed == nil {
		s.changed = make(chan struct{})
	}
	return s.changed
}

func (s *signal) wake() {
	if s.changed != nil {
		close(s.changed)
		s.changed = nil
	}
}

// JoinMessage gives a message of the person to the turn that runs, at its next step. If none
// runs, the message starts one.
func (a *NativeLoop) JoinMessage(ctx context.Context, message json.RawMessage) (string, error) {
	return a.appendInboxMessage(ctx, "", message)
}
