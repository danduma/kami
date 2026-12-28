package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/assembly"
	"kami/harness/jobs"
	"kami/harness/tools"
	"kami/internal/approvals"
	"kami/internal/connectors"
	"kami/internal/hostruntime"
	"kami/internal/scheduled"
)

// holdChat gives a chat the tools for accounts that it has in the Host.
func (d *plannedDesk) holdChat(runtime *hostruntime.NativeRuntime, approval taskApprovals) {
	approval.follow(runtime)
	runtime.Factory.LocalToolSource = func(ctx context.Context, _ string) ([]agent.Tool, error) {
		return heldTools(nil, d.accounts, func() connectors.Scope {
			scope := connectors.Scope{All: true, Workspace: runtime.Identity.Workspace, Origin: approvals.Origin{Chat: runtime.Identity.SessionID, Task: turnTask(runtime.OpenTurn())}}
			approval.hold(&scope, approval.ofTurn(runtime.OpenTurnEvents()))
			return scope
		}), nil
	}
}

// openChat opens a chat with those tools, after prepare.
func (d *plannedDesk) openChat(t *testing.T, prepare func(*hostruntime.NativeRuntime)) *hostruntime.NativeRuntime {
	t.Helper()
	build := d.native.Build
	d.native.Build = func(id string, resume bool) (*hostruntime.NativeRuntime, error) {
		runtime, err := build(id, resume)
		if err != nil {
			return nil, err
		}
		d.holdChat(runtime, taskApprovals{planned: d.planned, requests: d.desk.Get})
		if prepare != nil {
			prepare(runtime)
		}
		return runtime, nil
	}
	runtime, err := d.native.Activate(t.Context(), uuid.NewString(), false)
	if err != nil {
		t.Fatal(err)
	}
	return runtime
}

func (d *plannedDesk) remind(t *testing.T, chat string, planned ...scheduled.Task) {
	t.Helper()
	var items []map[string]string
	for _, task := range planned {
		items = append(items, map[string]string{"schedule_id": task.ID})
	}
	list, _ := json.Marshal(items)
	if _, err := d.native.DeliverSchedule(t.Context(), chat, "[SCHEDULE REMINDER BATCH]\nThis is\nreminders_json: "+string(list)+"\n"); err != nil {
		t.Fatal(err)
	}
}

func turnsEnded(t *testing.T, runtime *hostruntime.NativeRuntime, count int) {
	t.Helper()
	eventually(t, fmt.Sprint(count, " turns ended"), func() bool {
		events, err := runtime.DurableSessionEvents()
		if err != nil {
			t.Fatal(err)
		}
		ended := 0
		for _, event := range events {
			if event.Type == "turn/end" {
				ended++
			}
		}
		return ended >= count
	})
}

// A turn is for two scheduled tasks that ask first. The owner is told of one of them and switches it
// off before answering. The other still holds for what the chat does then.
func TestAnOutcomeKeepsEveryTask(t *testing.T) {
	d := newPlannedDesk(t, scriptedModel(t, func(number int, _ string) []any {
		if number%2 == 1 { // Every turn makes one change and ends.
			return backgroundCall("connected_api", deleteItem((number+1)/2))
		}
		return backgroundText("Noted.")
	}))
	report, tidy := d.set(t, "Report", true), d.set(t, "Tidy up", true)
	runtime := d.openChat(t, nil)
	refuse := func(r approvals.Request, ended int) {
		t.Helper()
		if _, err := d.desk.Answer(r.ID, r.Hash, false); err != nil {
			t.Fatal(err)
		}
		turnsEnded(t, runtime, ended)
	}

	d.remind(t, runtime.Identity.SessionID, report, tidy)
	turnsEnded(t, runtime, 1)
	first := d.waiting(t, 1)
	if first.Note != report.Note || !slices.Equal(first.Notes, []string{report.Note, tidy.Note}) {
		t.Fatalf("%+v", first)
	}
	d.set(t, "Report", false)
	refuse(first, 2)
	second := d.waiting(t, 1)
	if second.Note != tidy.Note || !strings.Contains(second.Detail, "tasks/2") || !slices.Equal(second.Notes, first.Notes) {
		t.Fatalf("%+v", second)
	}

	// None of them asks any more.
	d.set(t, "Tidy up", false)
	refuse(second, 3)
	d.waiting(t, 0)
	if made := d.web.made(); !slices.Equal(made, []string{"DELETE /api/v1/tasks/3"}) {
		t.Fatalf("changed: %v", made)
	}
}

// jobShell runs every command until it is told to finish.
type jobShell struct{ finish chan struct{} }

func (jobShell) Run(context.Context, string, string, int) (tools.ShellResult, error) {
	return tools.ShellResult{}, errors.New("only background jobs are expected")
}

func (s jobShell) RunStreaming(ctx context.Context, _, _ string, _ int, _ func(string, []byte)) (tools.ShellResult, error) {
	select {
	case <-s.finish:
		return tools.ShellResult{}, nil
	case <-ctx.Done():
		return tools.ShellResult{}, ctx.Err()
	}
}

type jobBuilder struct {
	assembly.NativeBuilder
	shell jobShell
}

func (b jobBuilder) BuildNative(ctx context.Context, id assembly.NativeRuntimeIdentity, cwd string) (assembly.Resources, error) {
	resources, err := b.NativeBuilder.BuildNative(ctx, id, cwd)
	if err == nil {
		resources.Shell = b.shell
		resources.Jobs, err = jobs.New(context.Background(), 2, 1024, nil)
	}
	return resources, err
}

// The end of a background command starts a turn of its own. If a task's turn started the
// command, that turn is still the task's work; if the owner's did, it is not.
func TestAScheduledTasksBackgroundCommandAsksFirst(t *testing.T) {
	d := newPlannedDesk(t, scriptedModel(t, func(number int, _ string) []any {
		switch number % 4 {
		case 1:
			return backgroundCall("shellexecute", map[string]any{"command": "collect the list", "run_in_background": true})
		case 3: // The end of the command woke the chat.
			return backgroundCall("connected_api", deleteItem((number+1)/4))
		}
		return backgroundText("Noted.")
	}))
	task := d.set(t, "Tidy up", true)
	shell := jobShell{finish: make(chan struct{})}
	runtime := d.openChat(t, func(runtime *hostruntime.NativeRuntime) {
		runtime.Factory.Builder = jobBuilder{runtime.Factory.Builder, shell}
	})

	d.remind(t, runtime.Identity.SessionID, task)
	turnsEnded(t, runtime, 1)
	shell.finish <- struct{}{}
	turnsEnded(t, runtime, 2)
	if made := d.web.made(); len(made) != 0 {
		t.Fatalf("changed without asking: %v", made)
	}
	if r := d.waiting(t, 1); r.Note != task.Note || !strings.Contains(r.Detail, "tasks/1") {
		t.Fatalf("%+v", r)
	}

	if _, err := runtime.SubmitText(t.Context(), "Collect the list and delete item 2."); err != nil {
		t.Fatal(err)
	}
	turnsEnded(t, runtime, 3)
	shell.finish <- struct{}{}
	turnsEnded(t, runtime, 4)
	d.waiting(t, 1)
	if made := d.web.made(); !slices.Equal(made, []string{"DELETE /api/v1/tasks/2"}) {
		t.Fatalf("changed: %v", made)
	}
}
