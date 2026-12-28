package host

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"

	"github.com/google/uuid"

	"kami/plugin"
)

const browserGivenBack = "The owner has finished with the browser."

// givenBack tells a chat, once for each time, that the owner no longer uses its browser, so
// that Kami goes on. The word comes from the plugin, because a phone that was put away
// sends nothing.
func givenBack(ctx context.Context, streams *plugin.StreamHub, deliver func(ctx context.Context, chat, id, text string) error) {
	events, stop := streams.Subscribe()
	defer stop()
	type message struct{ Type, AgentSessionID, BrowserSession, Hold string }
	released := make(chan message, 64)
	done := make(chan struct{})
	go func() { // A chat can take a while to open, and the stream does not wait.
		defer close(done)
		for m := range released {
			id := uuid.NewSHA1(uuid.NameSpaceOID, []byte("browser-hold:"+m.AgentSessionID+":"+m.Hold)).String()
			if err := deliver(ctx, m.AgentSessionID, id, browserGivenBack); err != nil && ctx.Err() == nil {
				slog.Error("tell the chat that the owner has finished with the browser", "chat", m.AgentSessionID, "error", err)
			}
		}
	}()
	defer func() { close(released); <-done }()
	for {
		select {
		case <-ctx.Done():
			return
		case event := <-events:
			var m message
			if event.Channel != browserChannel || !bytes.Contains(event.Message[:min(len(event.Message), 400)], []byte(`"session.released"`)) || json.Unmarshal(event.Message, &m) != nil ||
				m.Type != "session.released" || m.AgentSessionID == "" || m.Hold == "" {
				continue
			}
			select {
			case released <- m:
			case <-ctx.Done():
				return
			}
		}
	}
}
