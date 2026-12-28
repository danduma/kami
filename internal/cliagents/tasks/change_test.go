package tasks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kami/enginebridge"
	"kami/internal/cliagents"
)

// The folder of a change goes with the task, its helpers and its follow-ups, also after a
// restart, and nobody gets there by naming it.
func TestWorkOnKamiItselfKeepsItsFolder(t *testing.T) {
	root := t.TempDir()
	change := filepath.Join(cliagents.Folders{Root: root}.Changes(), "one")
	write(t, filepath.Join(change, "main.go"), "package main\n")
	git(t, change, "init", "-q")
	leads, leadGoesOn := gate(t)
	a := &accounts{recordings: map[string][]string{
		"first":  {session(t, begin(3), leads, end(3, "Done."), begin(4), end(4, "Done.")), resumed(t, begin(3), end(3, "Done again."))},
		"second": {session(t, begin(3), end(3, "Looked."))}}}
	h := start(t, root, a)
	in := in("", "first")
	in.Change = change
	lead := h.begin(in).Task
	h.running(lead.ID)
	h.helps(lead.ID, HelperStart{Name: "Coder", Agent: enginebridge.AgentChoice{Account: "second"}})
	leadGoesOn()
	eventually(t, "the task is done", func() bool { return h.state(lead.ID) == "completed" })
	for at := range 2 {
		if o := a.openedWith(t, at); o.Change != change || o.Workspace != change || slices.Contains(o.AlsoWrite, change) {
			t.Fatalf("process %d works in %q, change %q, may also write %q", at, o.Workspace, o.Change, o.AlsoWrite)
		}
	}
	detail, err := h.Read(t.Context(), "chat", lead.ID)
	if err != nil {
		t.Fatal(err)
	}
	if raw, _ := json.Marshal(detail); !strings.Contains(string(raw), "main.go") {
		t.Fatalf("the changed file is not shown: %s", raw)
	}
	h.stop()

	h = start(t, root, a)
	if err := h.Send(t.Context(), Message{Caller: "chat", ID: lead.ID, Text: "One more."}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "it goes on", func() bool { return h.state(lead.ID) == "completed" && slices.Contains(h.answers(), "Done again.") })
	if o := a.openedWith(t, 2); o.Change != change || o.Workspace != change {
		t.Fatalf("after a restart it works in %q, change %q", o.Workspace, o.Change)
	}

	named := in
	named.Change, named.Workspace, named.CWD = "", filepath.Join(root, "workspaces"), change
	if err := os.MkdirAll(named.Workspace, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Start(t.Context(), named); err == nil {
		t.Fatal("a task got the folder of a change by naming it")
	}
	named.CWD, named.AlsoWrite = "", []string{change}
	if _, err := h.Start(t.Context(), named); err == nil {
		t.Fatal("a task may also write in the folder of a change by naming it")
	}
}
