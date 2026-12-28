package host

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"kami/plugin"
)

func TestKamiHearsOnceThatTheOwnerHasFinishedWithTheBrowser(t *testing.T) {
	streams := plugin.NewStreamHub()
	defer streams.Register("one", plugin.StreamEvent{Plugin: "agent-browser", InstanceID: "agent-browser", Channel: "browser"}, nil)()
	defer streams.Register("other", plugin.StreamEvent{Plugin: "other", InstanceID: "other", Channel: "news"}, nil)()
	type told struct{ chat, id, text string }
	heard, ended := make(chan told, 8), make(chan struct{})
	ctx, cancel := context.WithCancel(t.Context())
	ready := make(chan struct{})
	go func() {
		defer close(ended)
		close(ready)
		givenBack(ctx, streams, func(_ context.Context, chat, id, text string) error {
			heard <- told{chat, id, text}
			return errors.New("one that fails does not stop the next")
		})
	}()
	<-ready
	send := func(source, kind, chat, hold string) {
		message, _ := json.Marshal(map[string]string{"type": kind, "agentSessionId": chat, "browserSession": "default", "hold": hold})
		streams.Publish(source, message)
	}
	// The first ones can come before the reader is there.
	var first told
	for first.chat == "" {
		send("one", "session.released", "chat-a", "hold-1")
		select {
		case first = <-heard:
		default:
		}
	}
	send("one", "session.held", "chat-a", "hold-2")
	send("other", "session.released", "chat-a", "hold-2")
	send("one", "session.released", "chat-b", "hold-3")
	for {
		next := <-heard
		if next == first {
			continue // The same id: the chat takes it once.
		}
		if next.chat != "chat-b" || next.text != browserGivenBack || next.id == first.id || first.text != browserGivenBack {
			t.Fatal(first, next)
		}
		break
	}
	cancel()
	<-ended
}
