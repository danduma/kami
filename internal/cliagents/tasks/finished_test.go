package tasks

import (
	"testing"
	"time"
)

func TestFinishedTasksSayWhenAndHowTheyEnded(t *testing.T) {
	waits, open := gate(t)
	h := start(t, t.TempDir(), &accounts{recordings: map[string][]string{
		"first": {session(t, begin(3), end(3, "One. Two."))}, "second": {session(t, begin(3), waits, end(3, "Later."))}}})
	before := time.Now()
	done := h.begin(work(t, "chat")).Task
	in := work(t, "chat")
	in.Agent.Account = "second"
	stopped := h.begin(in).Task
	eventually(t, "the first result", func() bool { return h.state(done.ID) == "completed" && h.state(stopped.ID) == "running" })
	list, err := h.Finished(t.Context())
	if err != nil || len(list) != 1 || list[0].ID != done.ID || list[0].State != "completed" || list[0].Answer != "One. Two." || list[0].At.Before(before) || list[0].At.After(time.Now()) {
		t.Fatalf("%+v %v", list, err)
	}
	if _, err := h.Delete(t.Context(), "chat", done.ID); err != nil {
		t.Fatal(err)
	}
	open()
	eventually(t, "the second result", func() bool { return h.state(stopped.ID) == "completed" })
	if list, err = h.Finished(t.Context()); err != nil || len(list) != 1 || list[0].ID != stopped.ID {
		t.Fatalf("%+v %v", list, err)
	}
}
