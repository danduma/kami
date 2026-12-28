package host

import (
	"cmp"
	"encoding/json"
	"log/slog"
	"time"

	"kami/harness/agent"
	"kami/harness/clock"
	sessionformat "kami/harness/session"
	"kami/internal/scheduled"
)

// scheduleText is what a reminder of the schedule says to the agent.
func scheduleText(event sessionformat.Event) (string, bool) {
	var message struct {
		Source  struct{ Kind, Form string }
		Content []struct{ Type, Text string }
	}
	if event.Type != "user/message" || json.Unmarshal(event.Data, &message) != nil || message.Source.Kind != "schedule" || message.Source.Form != "" {
		return "", false
	}
	text := ""
	for _, block := range message.Content {
		text += block.Text
	}
	return text, text != ""
}

// remindedTasks names the scheduled tasks that the schedule messages of a turn ask for.
func remindedTasks(planned *scheduled.Tasks, events []sessionformat.Event) []string {
	var paths []string
	for _, event := range events {
		if text, ok := scheduleText(event); ok {
			paths = append(paths, planned.Reminded(text)...)
		}
	}
	return paths
}

// turnOutcome is what a finished turn left for the owner.
type turnOutcome struct {
	turn    uint64
	text    string // the last thing that the owner can read
	message string
	seq     uint64
	end     string // completed, or why it ended before that
	failure string
	stopped bool // by the owner
}

func outcomeOfTurn(events []sessionformat.Event) turnOutcome {
	out := turnOutcome{end: "completed"}
	for _, event := range events {
		switch event.Type {
		case "assistant/message":
			if text := visibleText(event); text != "" {
				out.text, out.seq, out.message = text, event.Seq, sessionformat.MessageBubble(events, event.Seq)
			}
		case "turn/end":
			var end struct {
				Turn   uint64
				Reason struct {
					Kind    string
					Error   struct{ Message string }
					Failure struct{ Message string }
					Reason  struct{ Kind string }
				}
			}
			if json.Unmarshal(event.Data, &end) == nil {
				out.turn, out.end, out.failure = end.Turn, end.Reason.Kind, end.Reason.Error.Message+end.Reason.Failure.Message
				out.stopped = end.Reason.Kind == "aborted" && end.Reason.Reason.Kind == "user"
			}
		}
	}
	return out
}

// recordTasks keeps the end of a turn as the result of the scheduled tasks it was for.
func recordTasks(planned *scheduled.Tasks, sessionID string, events []sessionformat.Event) {
	paths := remindedTasks(planned, events)
	if len(paths) == 0 {
		return
	}
	outcome := outcomeOfTurn(events)
	result := scheduled.Result{Outcome: "completed", SessionID: sessionID, At: clock.Now().UTC().Format(time.RFC3339),
		Seq: outcome.seq, MessageID: outcome.message, Text: outcome.text}
	if outcome.end != "completed" {
		result.Outcome, result.Error = "failed", cmp.Or(outcome.failure, outcome.end)
	}
	for _, path := range paths {
		if err := planned.Record(path, result); err != nil {
			slog.Error("record the result of a scheduled task", "note", path, "error", err)
		}
	}
}

// newsTasks tells the background Agent what the owner wants done when something comes in,
// and gives the scheduled tasks that it told of.
func newsTasks(planned *scheduled.Tasks) (agent.RuntimeContextSection, []scheduled.Task) {
	section := agent.RuntimeContextSection{Name: "proactive:tasks"}
	rows, err := planned.News()
	if err != nil {
		slog.Error("read the scheduled tasks for background work", "error", err)
		section.Text = "The owner's scheduled tasks for news could not be read in this run."
		return section, nil
	}
	data, _ := json.Marshal(rows)
	section.Text = "Scheduled tasks that the owner set up in their topics or, with the topic main, in the main chat, to be done when news fits them. This list replaces earlier ones. For each new mail, event or other item in this run, decide whether it fits a task; if so do what its instructions say, now, and tell the user what came of it with message_owner, giving the note of the task as task. Do nothing for a task that nothing fits. Whatever its instructions say needs approval must not be done without it. lastResult is what came of it before: " + string(data)
	return section, rows
}
