package host

import (
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"sync/atomic"

	sessionformat "kami/harness/session"
	"kami/internal/approvals"
	"kami/internal/cliagents/tasks"
	"kami/internal/connectors"
	"kami/internal/hostruntime"
	"kami/internal/scheduled"
)

// backgroundNote names the background Agent's own work, which is no scheduled task of the owner's.
const backgroundNote = "background"

// taskApprovals works out what the scheduled tasks behind a piece of work ask for, so that a scheduled task
// that wants the owner asked first also gets that from the agents it gives work to.
type taskApprovals struct {
	planned *scheduled.Tasks
	tasks   *atomic.Pointer[tasks.Service] // empty while there are no CLI agents
	// requests finds what the owner was asked, by the id that its outcome has as a message.
	requests func(id string) (approvals.Request, error)
}

// hold puts work for scheduled tasks under what they ask for, and names the first scheduled task that asks.
// The others are kept too: the owner can change that one before the outcome.
func (a taskApprovals) hold(scope *connectors.Scope, of tasks.Approval) {
	if len(of.Notes) == 0 {
		return
	}
	scope.Origin.Notes, scope.Origin.TaskIDs = of.Notes, a.planned.IDs(of.Notes)
	scope.Origin.Note, scope.Origin.AskFirst, scope.AskFirst = of.Notes[0], of.AskFirst, of.AskFirst
	if !of.AskFirst {
		return
	}
	i := slices.IndexFunc(of.Notes, func(path string) bool { return a.planned.AskFirst([]string{path}) })
	if i < 0 {
		i = slices.IndexFunc(of.Notes, a.planned.Gone)
	}
	if i > 0 {
		scope.Origin.Note = of.Notes[i]
	}
}

// ofTask is what holds for a task now.
func (a taskApprovals) ofTask(id string) tasks.Approval {
	if a.tasks == nil || a.tasks.Load() == nil {
		return tasks.Approval{}
	}
	task, _ := a.tasks.Load().Task(id)
	return a.now(task.Approval)
}

// ofRequest is what holds for the work that goes on after the outcome of a request. The
// message can also be other news, which has no request.
func (a taskApprovals) ofRequest(id string) tasks.Approval {
	request, err := a.requests(id)
	if err != nil && !errors.Is(err, approvals.ErrNotFound) {
		slog.Error("look for the scheduled task behind an outcome", "request", id, "error", err)
	}
	paths := request.Notes
	if len(paths) == 0 && request.Note != "" && request.Note != backgroundNote {
		paths = []string{request.Note} // Saved before requests kept all of them.
	}
	return a.now(tasks.Approval{Notes: paths, AskFirst: request.AskFirst})
}

// now brings what was saved up to date. The owner can change a scheduled task while its work goes on.
// If the scheduled task's note is gone, what it asked for when it gave the work still counts.
func (a taskApprovals) now(approval tasks.Approval) tasks.Approval {
	if len(approval.Notes) > 0 {
		approval.AskFirst = a.planned.AskFirst(approval.Notes) || approval.AskFirst && slices.ContainsFunc(approval.Notes, a.planned.Gone)
	}
	return approval
}

// carried is what a message takes along of this, or nil if there is nothing.
func carried(approval tasks.Approval) json.RawMessage {
	if len(approval.Notes) == 0 {
		return nil
	}
	data, _ := json.Marshal(approval) // Strings and a bool.
	return data
}

// follow has the background jobs that a chat starts take along what holds for their turn.
func (a taskApprovals) follow(runtime *hostruntime.NativeRuntime) {
	runtime.JobApproval = func() json.RawMessage { return carried(a.ofTurn(runtime.OpenTurnEvents())) }
}

// ofTurn is for a turn of a chat: from the scheduled tasks it was started for, from what its messages
// take along, from the tasks whose news it answers, and from the requests whose outcome it
// hears.
func (a taskApprovals) ofTurn(events []sessionformat.Event) tasks.Approval {
	var approval tasks.Approval
	approval.Add(tasks.Approval{Notes: remindedTasks(a.planned, events)})
	approval.AskFirst = a.planned.AskFirst(approval.Notes)
	for _, event := range events {
		var message struct {
			ID     string `json:"id"`
			Source struct {
				Kind     string         `json:"kind"`
				Sender   string         `json:"senderSessionId"`
				Approval tasks.Approval `json:"approval"`
			} `json:"source"`
		}
		if event.Type != "user/message" || json.Unmarshal(event.Data, &message) != nil {
			continue
		}
		approval.Add(a.now(message.Source.Approval))
		if message.Source.Kind != "agent-message" {
			continue
		}
		for _, of := range []tasks.Approval{a.ofTask(message.Source.Sender), a.ofRequest(message.ID)} {
			approval.Add(of)
		}
	}
	return approval
}
