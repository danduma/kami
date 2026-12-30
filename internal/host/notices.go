package host

import (
	"cmp"
	"context"
	"encoding/json"
	"log/slog"
	"strings"

	"kami/harness/content"
	sessionformat "kami/harness/session"
	"kami/internal/board"
	"kami/internal/hostruntime"
	"kami/providers/image/codex"
)

type codexImages struct{ client *codex.Client }

func (c codexImages) Generate(ctx context.Context, _ string, prompt string, references ...content.ImageInput) ([]byte, string, error) {
	return c.client.Generate(ctx, prompt, references...)
}

// announcement is what the phone says about a turn that has ended: the last answer, with the
// answers that Kami offers below it. A schedule or the background Agent can have started the
// turn, unless it is the quiet result of an agent. If the owner did, it is a reply. offers are
// the answers that the Host put below messages.
func announcement(chat string, events []sessionformat.Event, offers map[string][]sessionformat.OfferedAnswer) (board.Notice, bool) {
	unprompted, reply := false, false
	var last sessionformat.ReplyParts
	reaction, shown := "", ""
	for _, event := range events {
		switch event.Type {
		case "user/message":
			var message struct {
				Source struct {
					Kind     string        `json:"kind"`
					Form     string        `json:"form"`
					RPCID    string        `json:"rpcId"`
					Delivery relayDelivery `json:"delivery"`
				} `json:"source"`
			}
			if json.Unmarshal(event.Data, &message) != nil {
				continue
			}
			switch message.Source.Kind {
			case "user":
				if message.Source.RPCID == "" { // No client sent it.
					return board.Notice{}, false
				}
				reply = true
			case "user-question-reply":
				reply = true
			case "schedule", "agent-message":
				// A notice waits for a turn that something else starts.
				unprompted = unprompted || message.Source.Form != "notice" && !message.Source.Delivery.Quiet
			}
		case "assistant/message":
			parts := sessionformat.SplitReply(writtenText(event))
			reaction = cmp.Or(parts.Reaction, reaction)
			if strings.TrimSpace(parts.Text) != "" {
				last = parts
			}
		case "tool/result":
			shown = cmp.Or(shownBy(event), shown)
		}
	}
	if !unprompted && !reply {
		return board.Notice{}, false
	}
	notice := board.Notice{SessionID: chat, Text: last.Text, Reply: reply, Replies: last.Options}
	notice.MessageID, notice.MessageSeq = announcedMessage(events)
	if offered := offers[notice.MessageID]; notice.MessageID != "" && len(offered) > 0 {
		notice.Replies = nil
		for _, answer := range offered {
			notice.Replies = append(notice.Replies, answer.Text)
		}
	}
	if reply {
		switch outcome := outcomeOfTurn(events); {
		case outcome.stopped:
			return board.Notice{}, false
		case outcome.end == "error":
			notice.Text, notice.Replies = "I could not finish my answer.", nil
		case strings.TrimSpace(notice.Text) == "":
			notice.Text = cmp.Or(shown, reaction)
		}
	}
	return notice, strings.TrimSpace(notice.Text) != ""
}

func writtenText(event sessionformat.Event) string {
	var data struct {
		Message struct{ Content []struct{ Type, Text string } }
	}
	if json.Unmarshal(event.Data, &data) != nil {
		return ""
	}
	var parts []string
	for _, block := range data.Message.Content {
		if block.Type == "text" && strings.TrimSpace(block.Text) != "" {
			parts = append(parts, strings.TrimSpace(block.Text))
		}
	}
	return strings.Join(parts, "\n")
}

// shownBy says in words what a card shows, for an answer without a text.
func shownBy(event sessionformat.Event) string {
	var data struct {
		Meta struct{ Card struct{ Text string } }
	}
	if json.Unmarshal(event.Data, &data) != nil {
		return ""
	}
	return data.Meta.Card.Text
}

// announceTurn puts what a turn of the chat has said on the phone.
func announceTurn(runtime *hostruntime.NativeRuntime, pages *board.Store, events []sessionformat.Event) {
	marks, err := runtime.ChatMarks()
	if err != nil {
		slog.Warn("read the offered answers for a phone notice", "error", err)
	}
	if notice, news := announcement(runtime.Identity.SessionID, events, marks.Offers); news {
		if err := pages.Announce(notice); err != nil {
			slog.Warn("record phone notice", "error", err)
		}
	}
}
