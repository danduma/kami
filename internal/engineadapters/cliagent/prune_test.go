package cliagent

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/internal/cliagents/driver"
)

func TestALongJournalKeepsItsEventsAndOneWholeState(t *testing.T) {
	root := t.TempDir()
	e, _ := testEngine(t, root)
	e.pause = true
	e.compactAfter = 20_000
	s := newSession(t, e).(*session)
	if _, err := s.Submit(t.Context(), input("Build the shelf.")); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	for i := range 60 {
		id := string(rune('a' + i%26))
		s.event(driver.Event{Kind: driver.Said, Text: strings.Repeat("Measuring the wall. ", 20)})
		s.event(driver.Event{Kind: driver.ToolStarted, ToolID: id, Label: "shell", Text: "ls"})
		s.event(driver.Event{Kind: driver.ToolEnded, ToolID: id, Label: "shell", Outcome: driver.Completed, Text: "plan.txt"})
	}
	want := copyJSON(s.data)
	s.mu.Unlock()

	path := filepath.Join(s.folder(), "journal.jsonl")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// Without compaction, each of the 180 rows repeats a state of several kilobytes.
	rows := bytes.Split(bytes.TrimSuffix(data, []byte{'\n'}), []byte{'\n'})
	whole := 0
	for _, line := range rows {
		var row record
		if err := json.Unmarshal(line, &row); err != nil {
			t.Fatal(err)
		}
		if row.State.Token != "" {
			whole++
		}
	}
	if whole > 10 || len(rows) < 180 {
		t.Fatalf("%d of %d rows have the whole state, in %d bytes", whole, len(rows), len(data))
	}
	var last record
	if err := json.Unmarshal(rows[len(rows)-1], &last); err != nil {
		t.Fatal(err)
	}
	if last.State.Token == "" {
		t.Fatal("the last row has no whole state")
	}
	log := readLog(t, e, s, 0, 1000)
	if log.Total != 120 || log.Entries[0].Text != strings.Repeat("Measuring the wall. ", 20) || log.Entries[119].Output != "plan.txt" {
		t.Fatalf("the log has %d entries: %+v", log.Total, log.Entries[:2])
	}
	if err := e.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
	restarted, _ := testEngine(t, root)
	resumed, err := restarted.Resume(t.Context(), s.Ref())
	if err != nil {
		t.Fatal(err)
	}
	got := resumed.(*session)
	got.mu.Lock()
	state := copyJSON(got.data)
	got.mu.Unlock()
	state.Shutdown, want.Shutdown = false, false
	if !reflect.DeepEqual(state, want) {
		t.Fatal("the state changed")
	}
	if again := readLog(t, restarted, got, 0, 1000); !reflect.DeepEqual(again.Entries, log.Entries) {
		t.Fatal("the log changed")
	}
}

func TestAQuietTaskGivesUpTheCLIsConversation(t *testing.T) {
	e, b := testEngine(t, t.TempDir(), fixture(t, anyTurn(strings.ReplaceAll(endTurn, "Done.", "The shelf hangs."))), fixture(t, anyTurn(endTurn)))
	s := newSession(t, e).(*session)
	first, err := s.Submit(t.Context(), input("Hang the shelf in the hall."))
	if err != nil {
		t.Fatal(err)
	}
	await(t, s, first)

	s.mu.Lock()
	s.retire() // It ended just now.
	kept := slices.Clone(s.data.Copies)
	for _, r := range s.data.Runs {
		r.At, r.Ended = r.At.Add(-retireAfter-time.Hour), r.Ended.Add(-retireAfter-time.Hour)
	}
	s.retire()
	s.mu.Unlock()
	if len(kept) != 1 {
		t.Fatalf("a recent conversation was given up: %v", kept)
	}
	eventually(t, "the conversation is deleted", func() bool { return slices.Equal(b.deleted(), []string{"first/fixture"}) })

	// The second recording accepts only thread/start, so resuming would fail.
	next, err := s.Submit(t.Context(), input("Now the mirror."))
	if err != nil {
		t.Fatal(err)
	}
	if st := await(t, s, next); st.Execution != "completed" {
		t.Fatal(st)
	}
	text := sentText(t, s, next)
	for _, want := range []string{afterRetiring, "Hang the shelf in the hall.", "The shelf hangs.", "Now the mirror."} {
		if !strings.Contains(text, want) {
			t.Fatalf("the handover lost %q: %s", want, text)
		}
	}
	if strings.Contains(text, afterForgetting) {
		t.Fatal(text)
	}
}
