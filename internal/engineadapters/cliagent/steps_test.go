package cliagent

import (
	"slices"
	"testing"

	"kami/enginebridge"
	"kami/internal/cliagents/driver"
)

// The apps say in a few lines what an agent did, so they need every step and not only the last messages.
func TestViewHasEveryStepAndTheResultsOfSearches(t *testing.T) {
	e, _ := testEngine(t, t.TempDir())
	e.pause = true
	raw := newSession(t, e)
	s := raw.(*session)
	if _, err := s.Submit(t.Context(), input("Find a flat.")); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	for _, ev := range []driver.Event{
		{Kind: driver.ToolStarted, ToolID: "1", Label: "webSearch"}, // Codex names the search later, and never says what it found.
		{Kind: driver.ToolStarted, ToolID: "1", Label: "webSearch", Text: "flats in Porto"},
		{Kind: driver.ToolEnded, ToolID: "1", Label: "webSearch"},
		{Kind: driver.ToolStarted, ToolID: "2", Label: "WebSearch", Text: "Porto gym"},
		{Kind: driver.ToolEnded, ToolID: "2", Label: "WebSearch", Text: "Links: [{\"title\":\"a\",\"url\":\"https://a", Whole: `Links: [{"title":"a","url":"https://a.example"},{"title":"b","url":"https://b.example"}]`},
		{Kind: driver.ToolStarted, ToolID: "3", Label: "shell", Text: "cat list.json"},
		{Kind: driver.ToolEnded, ToolID: "3", Label: "shell", Text: `{"url":"https://c.example"}`},
		{Kind: driver.Said, Text: "Two flats fit."},
	} {
		s.event(ev)
	}
	s.mu.Unlock()
	view, err := e.View(t.Context(), enginebridge.SessionRef(raw.Ref()), 1)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"webSearch: flats in Porto", "WebSearch: Porto gym", "shell: cat list.json"}; !slices.Equal(view.Steps, want) || view.Found != 2 || len(view.Messages) != 1 {
		t.Fatalf("steps %q, found %d, messages %q", view.Steps, view.Found, view.Messages)
	}
	if view, _ = e.View(t.Context(), raw.Ref(), 0); view.Steps != nil {
		t.Fatalf("a short look has all steps: %q", view.Steps)
	}
}
