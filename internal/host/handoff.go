package host

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/internal/hostruntime"
	"kami/internal/sessionmeta"
)

// handoffBudget bounds the context that a harness gets when it takes over a chat. The full
// history stays searchable with session_search.
const handoffBudget = 48 << 10

// handoffContext is what a harness needs to go on with a chat whose history it never
// saw: the latest summary, the recent turns as they were, open work, unanswered questions
// and what was decided about actions. It is built from Kami's own history, so it works
// when the harness that ran the chat before is gone.
func (c *hostConversations) handoffContext(ctx context.Context, chat string, prior []agent.Message) (string, error) {
	var out strings.Builder
	summary, recent := splitSummary(prior)
	if summary != "" {
		out.WriteString("Summary of the earlier conversation:\n" + summary + "\n\n")
	}
	if text := hostruntime.RecentTurns(recent, handoffBudget-out.Len()); text != "" {
		out.WriteString("Recent turns, exactly as they were:\n\n" + text + "\n\n")
	}
	if h := c.agents(); h != nil && h.Tasks != nil {
		if list, err := h.Tasks.List(ctx, chat); err == nil {
			var open []string
			for _, status := range list {
				if active(status) {
					line := fmt.Sprintf("- %s (agent_id %s): %s", status.Task.Description, status.Task.ID, status.State)
					if status.Step != "" {
						line += ", now " + status.Step
					}
					open = append(open, line)
				}
			}
			if len(open) > 0 {
				out.WriteString("Work still running for this chat; its news arrives as messages:\n" + strings.Join(open, "\n") + "\n\n")
			}
		}
	}
	if c.questions != nil {
		var asked []string
		for _, question := range c.questions.Pending(chat) {
			asked = append(asked, fmt.Sprintf("- %s (question_id %s)", question.Title, question.ID))
		}
		if len(asked) > 0 {
			out.WriteString("Questions to the owner that wait for an answer:\n" + strings.Join(asked, "\n") + "\n\n")
		}
	}
	out.WriteString("Earlier messages and files of this chat can be found with session_search. Actions that already happened are in the turns above; do not repeat them.")
	return out.String(), nil
}

// splitSummary finds the newest summary that compaction left, and the turns after it.
func splitSummary(messages []agent.Message) (string, []agent.Message) {
	for i := len(messages) - 1; i >= 0; i-- {
		kind := messages[i].SourceKind
		if kind == "compact-checkpoint" {
			return messages[i].Content, messages[i+1:]
		}
	}
	return "", messages
}

// invalidate marks every harness of the chats, and of the CLI sessions, that saw a fact
// which was forgotten or edited since. Their next turn starts a fresh session from
// Kami's history, which no longer holds it.
func (c *hostConversations) invalidate(chats, sessions []string) {
	records, err := c.metadata.ListScope("personal")
	if err != nil {
		slog.Warn("find the harnesses that saw a forgotten fact", "error", err)
	}
	for _, record := range records {
		if record.Binding == nil {
			continue
		}
		affected := slices.Contains(chats, record.SessionID)
		for _, state := range record.Binding.Engines {
			affected = affected || slices.Contains(sessions, state.Session.Handle)
		}
		if !affected {
			continue
		}
		if err := c.markStale(record.SessionID); err != nil {
			slog.Warn("stop a harness from resuming a forgotten fact", "chat", record.SessionID, "error", err)
		}
	}
	// A chat without metadata has no harness to invalidate.
}

func (c *hostConversations) markStale(chat string) error {
	return c.metadata.UpdateBinding(chat, func(b *sessionmeta.Binding) error {
		for key, state := range b.Engines {
			state.Stale, state.Run = true, ""
			b.Engines[key] = state
		}
		return nil
	})
}

// retire removes a CLI session that nothing may resume.
func (c *hostConversations) retire(ctx context.Context, ref enginebridge.SessionRef) error {
	if h := c.agents(); h != nil && h.Engine != nil {
		return h.Engine.DeleteSession(ctx, ref)
	}
	return nil
}
