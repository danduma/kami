package host

import (
	sessionformat "kami/harness/session"
	"kami/internal/cliagents/tasks"
	"kami/internal/connectors"
	"kami/internal/scheduled"
)

// asks is what the background Agent's run is held to: by the tasks whose news it answers,
// and by the news scheduled tasks it was given. Only the model knows which of its actions are for a
// scheduled task, so one that asks first holds for the whole run. Like sections, it is for tools of
// the Agent's own turn, which the driver waits for.
func (b *backgroundService) asks() tasks.Approval {
	a := b.approvals
	var approval tasks.Approval
	for _, task := range b.newsTasks {
		if of := a.now(approvalOf(task)); of.AskFirst {
			approval.Add(of)
		}
	}
	if b.live == nil {
		return approval
	}
	boundary := b.live.Session.TurnBoundary(sessionformat.LiveCut)
	if !boundary.Open {
		return approval
	}
	of := a.ofTurn(b.live.Session.EventsFrom(boundary.OpenTurnStartSeq))
	if of.AskFirst {
		approval.Add(of)
	}
	return approval
}

func approvalOf(task scheduled.Task) tasks.Approval {
	return tasks.Approval{Notes: []string{task.Note}, AskFirst: task.AskFirst}
}

// holdBackground is hold for work that has no chat of its own. The owner is asked in the
// chat of the scheduled task's topic, or in the main chat if scheduled tasks of several topics ask.
func (a taskApprovals) holdBackground(scope *connectors.Scope, of tasks.Approval) {
	if !of.AskFirst {
		return
	}
	a.hold(scope, of)
	if chat := a.planned.Chat(of.Notes); chat != "" {
		scope.Origin.Chat = chat
	}
}
