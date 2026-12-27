package hostruntime

import (
	"context"
	"errors"
	"time"

	sessionformat "kami/harness/session"
)

// React sets or, with an empty emoji, takes back the owner's reaction to one of
// Kami's messages. It starts no turn, so it does not wake the driver: the model
// hears of it with the owner's next message.
func (r *NativeRuntime) React(ctx context.Context, messageID, emoji string) error {
	return r.mark(ctx, func(s *sessionformat.LiveSession) error { return s.React(messageID, emoji) })
}

// Choose marks a message as answered that the owner answered in another chat. As with a
// reaction, the model hears of it later.
func (r *NativeRuntime) Choose(ctx context.Context, messageID, option string) error {
	return r.mark(ctx, func(s *sessionformat.LiveSession) error { return s.Choose(messageID, option) })
}

func (r *NativeRuntime) mark(ctx context.Context, set func(*sessionformat.LiveSession) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.live == nil || r.stopping || r.fatalErr != nil {
		return errors.New("native worker is not ready")
	}
	if err := set(r.live.Session); err != nil {
		return err
	}
	// The mark is in the Session now. A caller that leaves must not keep it
	// from being saved.
	flushCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	return r.live.Session.Flush(flushCtx)
}

// ChatMarks gives the saved reactions and choices of the chat.
func (r *NativeRuntime) ChatMarks() (sessionformat.ChatMarks, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.live == nil {
		return sessionformat.ChatMarks{}, errors.New("native worker is not ready")
	}
	return r.live.Session.ChatMarks(sessionformat.DurableCut)
}

// QuoteMessage finds a message of the chat that the owner answers.
func (r *NativeRuntime) QuoteMessage(messageID string) (sessionformat.MessageQuote, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.live == nil {
		return sessionformat.MessageQuote{}, errors.New("native worker is not ready")
	}
	return r.live.Session.QuoteMessage(messageID)
}
