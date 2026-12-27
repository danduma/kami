package host

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"time"

	"kami/harness/clock"
	"kami/harness/failure"
	sessionformat "kami/harness/session"
	"kami/internal/proactive"
)

const settleTimeout = 30 * time.Second

// offeredBelow tells the chat which buttons its message gets.
func offeredBelow(answers []sessionformat.OfferedAnswer) string {
	if len(answers) == 0 {
		return ""
	}
	texts := make([]string, len(answers))
	for i, answer := range answers {
		texts[i] = answer.Text
	}
	data, _ := json.Marshal(texts)
	return "\n\nKami puts these answers as buttons below your message: " + string(data) + ". So do not list or repeat them, and write no replies block. An answer that the user taps arrives as their next message. It is their decision: do what it says at once, and save what lasts."
}

// observeChoices follows up on the offered answers that the owner picked in this turn. The
// chat itself answers them like any other message.
func (b *backgroundService) observeChoices(sessionID string, events []sessionformat.Event) {
	if b.native == nil {
		return // There are no chats.
	}
	runtime, open := b.native.Session(sessionID)
	if !open {
		return
	}
	marks, err := runtime.ChatMarks()
	if err != nil {
		slog.Warn("read the picked answers", "chat", sessionID, "error", err)
		return
	}
	for _, choice := range marks.Choices {
		i := slices.IndexFunc(marks.Offers[choice.MessageID], func(a sessionformat.OfferedAnswer) bool { return a.Text == choice.Option })
		now := slices.ContainsFunc(events, func(e sessionformat.Event) bool { return e.Seq == choice.Seq && e.Type == "user/message" })
		if i < 0 || !now {
			continue
		}
		if marks.Offers[choice.MessageID][i].Stop {
			// The chat saves the rule too. This holds also if it does not.
			if err := b.recordFeedback(context.Background(), sessionID, choice.MessageID, string(proactive.Stop), choice.Option); err != nil {
				slog.Error("save that the owner wants no such messages", "chat", sessionID, "error", err)
			}
		}
		b.settleCopies(sessionID, choice)
	}
}

// settleCopies marks the same message as answered in the other chats that have it: an
// important one is in its topic and has a line in the main chat.
func (b *backgroundService) settleCopies(sessionID string, choice sessionformat.MessageChoice) {
	copies, err := b.learning.Copies(sessionID, choice.MessageID)
	if err != nil {
		slog.Warn("look for copies of an answered message", "error", err)
	}
	for _, other := range copies {
		release := clock.Hold()
		go func() { // The other chat may have to be opened first.
			defer release()
			ctx, cancel := context.WithTimeout(context.Background(), settleTimeout)
			defer cancel()
			if err := b.native.ChooseIn(ctx, other.SessionID, other.ChatMessageID, choice.Option); err != nil {
				failure.Report(ctx, err, "marking a message as answered in chat %s", other.SessionID)
			}
		}()
	}
}

// answeredRow is an outcome with the offered answer that the owner picked.
type answeredRow struct {
	proactive.LearningRecord
	Answer string `json:"answer,omitempty"`
}

// withAnswers reads them from the chats, so what the owner had Kami forget is not in them.
func (b *backgroundService) withAnswers(ctx context.Context, rows []proactive.LearningRecord) []answeredRow {
	type key struct{ chat, message string }
	picked, read := map[key]string{}, map[string]bool{}
	out := make([]answeredRow, len(rows))
	for i, row := range rows {
		out[i].LearningRecord = row
		if row.Outcome != proactive.Answered || b.native == nil {
			continue
		}
		for _, source := range row.Sources {
			if !read[source.SessionID] {
				read[source.SessionID] = true
				artifact, err := b.native.SessionArtifact(ctx, source.SessionID)
				if err != nil {
					slog.Warn("read the picked answers", "chat", source.SessionID, "error", err)
					continue
				}
				marks, err := sessionformat.FoldChatMarks(artifact.Events)
				if err != nil {
					slog.Warn("read the picked answers", "chat", source.SessionID, "error", err)
					continue
				}
				cuts := b.forgotten.Cuts(source.SessionID)
				for _, choice := range marks.Choices {
					if cuts != nil {
						if _, forgotten := cuts.Seqs[choice.Seq]; forgotten {
							continue
						}
					}
					picked[key{source.SessionID, choice.MessageID}] = choice.Option
				}
			}
			if answer := picked[key{source.SessionID, source.ChatMessageID}]; answer != "" {
				out[i].Answer = answer
				break
			}
		}
	}
	return out
}
