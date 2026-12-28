package cliagent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"kami/internal/cliagents/driver"
)

func readLog(t *testing.T, e *Engine, s *session, from, limit int) LogPage {
	t.Helper()
	page, err := e.Log(t.Context(), s.Ref(), from, limit)
	if err != nil {
		t.Fatal(err)
	}
	return page
}

func TestLogHasWhatAnAgentSaidAndTheWholeOutputOfItsTools(t *testing.T) {
	root := t.TempDir()
	e, _ := testEngine(t, root)
	e.pause = true
	s := newSession(t, e).(*session)
	if _, err := s.Submit(t.Context(), input("Build it.")); err != nil {
		t.Fatal(err)
	}
	tell := func(events ...driver.Event) {
		s.mu.Lock()
		defer s.mu.Unlock()
		for _, ev := range events {
			s.event(ev)
		}
	}
	long := strings.Repeat("built a part\n", 100)
	tell(
		driver.Event{Kind: driver.Said, Text: "I begin."},
		driver.Event{Kind: driver.ToolStarted, ToolID: "1", Label: "shell", Text: "npm run build"},
		driver.Event{Kind: driver.ToolStarted, ToolID: "2", Label: "webSearch"}, // Named when it has ended.
	)
	if page := readLog(t, e, s, -1, 10); page.Total != 3 || page.Entries[1].Outcome != "" || page.Entries[1].Text != "npm run build" {
		t.Fatalf("%+v", page)
	}
	tell(
		driver.Event{Kind: driver.ToolStarted, ToolID: "2", Label: "webSearch", Text: "globes"},
		driver.Event{Kind: driver.ToolEnded, ToolID: "2", Label: "webSearch", Outcome: driver.Completed},
		driver.Event{Kind: driver.ToolEnded, ToolID: "1", Label: "shell", Outcome: driver.Failed, Text: long[:500] + "…", Whole: long + "\nnpm run build", Shown: len(long)},
		driver.Event{Kind: driver.ToolStarted, ToolID: "3", Label: "edit", Text: "a.js", Changes: []driver.Change{{Path: "a.js", Diff: "-old\n+new"}}},
	)
	e.ToolReturned(s.data.Token, "HTTP 200 OK") // The log has it from the CLI already.
	want := []LogEntry{
		{Seq: 0, Kind: "said", Text: "I begin."},
		{Seq: 1, Kind: "tool", Tool: "shell", Text: "npm run build", Output: long, Outcome: "failed"},
		{Seq: 2, Kind: "tool", Tool: "webSearch", Text: "globes", Outcome: "completed"},
		{Seq: 3, Kind: "tool", Tool: "edit", Text: "a.js", Changes: []driver.Change{{Path: "a.js", Diff: "-old\n+new"}}},
	}
	if page := readLog(t, e, s, -1, 10); !reflect.DeepEqual(page.Entries, want) {
		t.Fatalf("%+v", page)
	}
	if page := readLog(t, e, s, -1, 1); page.Total != 4 || !reflect.DeepEqual(page.Entries, want[3:]) {
		t.Fatalf("the last: %+v", page)
	}
	if page := readLog(t, e, s, 1, 2); !reflect.DeepEqual(page.Entries, want[1:3]) {
		t.Fatalf("a part: %+v", page)
	}
	if page := readLog(t, e, s, 9, 2); page.Entries == nil || len(page.Entries) != 0 {
		t.Fatalf("after the end: %+v", page)
	}
	// Another start of the Host reads the same from the journal.
	fresh := &sessionLog{}
	page, err := fresh.page(filepath.Join(s.folder(), "journal.jsonl"), 0, 0, 10)
	if err != nil || !reflect.DeepEqual(page.Entries, want) {
		t.Fatalf("%+v, %v", page, err)
	}
}

func TestLogLeavesAnUnfinishedRowForTheNextTime(t *testing.T) {
	path := filepath.Join(t.TempDir(), "journal.jsonl")
	row := func(text string) string {
		return fmt.Sprintf(`{"kind":"message","event":{"Kind":"message","Text":%q},"state":{"context":%q}}`+"\n", text, strings.Repeat("x", 2<<20))
	}
	log, second := &sessionLog{}, row("two")
	if err := os.WriteFile(path, []byte(row("one")+second[:60]), 0o600); err != nil {
		t.Fatal(err)
	}
	if page, err := log.page(path, 0, 0, 10); err != nil || page.Total != 1 {
		t.Fatalf("%+v, %v", page, err)
	}
	if err := os.WriteFile(path, []byte(row("one")+second), 0o600); err != nil {
		t.Fatal(err)
	}
	if page, err := log.page(path, 0, 0, 10); err != nil || page.Total != 2 || page.Entries[1].Text != "two" {
		t.Fatalf("%+v, %v", page, err)
	}
}

func TestLogDoesNotSayWhatWasForgotten(t *testing.T) {
	e, _ := testEngine(t, t.TempDir())
	e.pause = true
	s := newSession(t, e).(*session)
	if _, err := s.Submit(t.Context(), input("Build it.")); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	s.event(driver.Event{Kind: driver.Said, Text: "Ana lives in Porto. The page is ready."})
	s.event(driver.Event{Kind: driver.ToolStarted, ToolID: "1", Label: "shell", Text: "make"})
	s.event(driver.Event{Kind: driver.ToolEnded, ToolID: "1", Label: "shell", Outcome: driver.Completed, Text: "Porto is in the output."})
	s.mu.Unlock()
	before := readLog(t, e, s, -1, 10)
	porto := func(text string) bool { return strings.Contains(text, "Porto") }
	if _, _, err := e.ForgetSessions(context.WithoutCancel(t.Context()), []string{s.Ref().Handle}, porto); err != nil {
		t.Fatal(err)
	}
	after := readLog(t, e, s, -1, 10)
	if after.Rewrites == before.Rewrites || after.Total != 2 || !strings.Contains(after.Entries[0].Text, "The page is ready.") || after.Entries[1].Text != "make" {
		t.Fatalf("%+v", after)
	}
	if slices.ContainsFunc(after.Entries, func(entry LogEntry) bool { return porto(entry.Text + entry.Output) }) {
		t.Fatalf("%+v", after)
	}
}

func TestForgettingKeepsThePartForShowing(t *testing.T) {
	cut := func(text string) string {
		return cutText(text, func(text string) bool { return strings.Contains(text, "Porto") })
	}
	text := "Built. \nPorto is here. \nDone."
	ev := changeEvent(driver.Event{Text: "Built…", Whole: text + "\nmore", Shown: len(text), Changes: []driver.Change{{Path: "a", Diff: "+Porto"}}}, cut)
	if got := shown(ev); !strings.HasPrefix(got, "Built.") || !strings.HasSuffix(got, "Done.") || strings.Contains(got, "Porto") || strings.Contains(ev.Changes[0].Diff, "Porto") {
		t.Fatalf("%q, %+v", got, ev)
	}
}
