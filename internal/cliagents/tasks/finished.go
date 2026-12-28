package tasks

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"kami/enginebridge"
	"kami/internal/cliagents/driver"
)

// Finished is a task whose work is over, for now or for good.
type Finished struct {
	Task
	At      time.Time // when that was, or when it was asked for in a task from before that was kept
	State   string    // completed, failed or cancelled
	Answer  string    // the last words of its agent
	Failure *enginebridge.Error
}

// Finished returns every task that is not at work now. Helpers belong to their task, and what
// a workflow asked for belongs to the workflow, unless its chat went on with it.
func (s *Service) Finished(ctx context.Context) ([]Finished, error) {
	engine, err := s.running()
	if err != nil {
		return nil, err
	}
	var list []Finished
	for _, task := range s.all() {
		if task.Deleting || task.Replaced || !task.Started || task.Lead != "" || task.OneOff && !task.continued() {
			continue
		}
		view, err := engine.View(ctx, task.ref(), 0)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err != nil {
			if enginebridge.Code(err) != driver.SessionMissing && !errors.Is(err, context.Canceled) {
				slog.Warn("read a finished task", "task", task.ID, "error", err)
			}
			continue // The others are still worth showing.
		}
		run := current(view.Runs)
		if run == nil || !run.State.Terminal() {
			continue
		}
		done := Finished{Task: task, At: run.Ended, State: run.State.Execution, Answer: run.Answer, Failure: run.State.Failure}
		if done.At.IsZero() {
			done.At = run.At
		}
		list = append(list, done)
	}
	return list, nil
}
