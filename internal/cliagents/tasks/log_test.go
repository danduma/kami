package tasks

import (
	"strings"
	"testing"

	"kami/internal/cliagents/driver"
	"kami/internal/engineadapters/cliagent"
)

func TestAListedLogEntryIsCutWhereItMattersLeast(t *testing.T) {
	long := "first line\n" + strings.Repeat("é", 4000) + "\nlast line"
	good := cutEntry(cliagent.LogEntry{Kind: "tool", Text: "make", Output: long, Outcome: string(driver.Completed), Changes: []driver.Change{{Path: "a", Diff: "+" + long}}}, listedText)
	if !good.Cut || !strings.HasPrefix(good.Output, "first line") || strings.Contains(good.Output, "last line") || strings.Contains(good.Changes[0].Diff, "last line") {
		t.Fatalf("%+v", good)
	}
	if bad := cutEntry(cliagent.LogEntry{Kind: "tool", Output: long, Outcome: string(driver.Failed)}, listedText); !bad.Cut || !strings.HasPrefix(bad.Output, "…é") || !strings.HasSuffix(bad.Output, "last line") {
		t.Fatalf("%+v", bad)
	}
	if whole := cutEntry(cliagent.LogEntry{Kind: "tool", Output: long}, wholeText); whole.Cut || whole.Output != long {
		t.Fatalf("%+v", whole)
	}
}

func TestLogOfATaskIsOnlyForThoseWhoMayDirectIt(t *testing.T) {
	h := start(t, t.TempDir(), &accounts{})
	if _, err := h.Log(t.Context(), "somebody", "none", -1, 0); err == nil {
		t.Fatal("a log of no task was read")
	}
}
