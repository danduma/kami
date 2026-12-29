package tasks

import (
	"time"

	"kami/internal/engineadapters/cliagent"
)

// Work is one time that somebody gave a task something to do. An app keeps its agent for
// years, and a chat can write to any task again, so one task can have many.
type Work struct {
	ID    string    `json:"id"`
	At    time.Time `json:"at"`
	State string    `json:"state"` // as that of a Status
	// Chat is where it was asked for, if that is not the task's Parent.
	Chat string `json:"chat,omitempty"`
}

// part is a Work with its runs: that of its message, and those that the engine added to it.
type part struct {
	Work
	runs   []cliagent.RunView
	joined bool // a later message joined its turn, and the work goes on there
}

// partsOf splits the runs of a task by who asked for them. Messages of other agents and of
// the Host belong to the work that they came in.
func partsOf(task Task, runs []cliagent.RunView) []part {
	var parts []part
	for _, run := range runs {
		chat := run.AskedIn()
		if run.Peer == nil && (chat != "" || run.Source == task.scope()) {
			parts = append(parts, part{Work: Work{ID: run.Ref.Handle, At: run.At, Chat: chat}})
		}
		if len(parts) == 0 {
			parts = append(parts, part{Work: Work{ID: run.Ref.Handle, At: run.At}})
		}
		last := &parts[len(parts)-1]
		last.runs = append(last.runs, run)
	}
	for i := range parts {
		p := &parts[i]
		p.State = current(p.runs).State.Execution
		if i == 0 {
			p.At = task.CreatedAt // The call that started the task was still running then.
		}
		if i+1 < len(parts) {
			last, next := p.runs[len(p.runs)-1], parts[i+1].runs[0]
			if p.joined = last.Turn != "" && last.Turn == next.Turn && (last.Ended.IsZero() || last.Ended.After(next.At)); p.joined {
				p.State = "completed"
			}
		}
	}
	return parts
}
