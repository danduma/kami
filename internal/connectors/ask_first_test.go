package connectors

import (
	"testing"

	"kami/internal/approvals"
)

// A scheduled task can ask for more approval than the connection does, never for less.
func TestAScheduledTaskCanAskMoreThanItsConnection(t *testing.T) {
	d := newDesk(t)
	task := Scope{All: true, AskFirst: true, Origin: approvals.Origin{Chat: "marketing", Note: "topics/marketing/scheduled/posts.md"}}
	write, read := Write, ReadOnly
	if _, err := d.Update(t.Context(), "todoist", Input{Access: &write}); err != nil {
		t.Fatal(err)
	}
	r := d.ask(t, task, deleteTask)
	if r.Chat != "marketing" || r.Note != task.Origin.Note {
		t.Fatalf("%+v", r)
	}
	d.allow(t, r)
	if done := <-d.reports; done.ID != r.ID || len(d.sent()) != 1 {
		t.Fatalf("%+v %v", done, d.sent())
	}
	task.AskFirst = false
	if _, err := d.call(t, task, deleteTask); err != nil || len(d.sent()) != 2 {
		t.Fatal("the connection's own choice no longer holds", err, d.sent())
	}
	task.AskFirst = true
	if _, err := d.Update(t.Context(), "todoist", Input{Access: &read}); err != nil {
		t.Fatal(err)
	}
	if _, err := d.call(t, task, deleteTask); err == nil || len(d.sent()) != 2 {
		t.Fatal("a scheduled task got past a connection that only reads", err)
	}
}
