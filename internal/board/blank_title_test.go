package board

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
)

// Models fill in fields that they mean to leave alone.
func TestABlankTitleKeepsTheTitleOfAGoal(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "board.json"))
	if err != nil {
		t.Fatal(err)
	}
	title, due := "Learn to juggle", "2027-03-01"
	goal, err := store.CreateGoal(GoalChange{Title: &title, Due: &due})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := (tool{store, "goals"}).Execute(context.Background(), json.RawMessage(`{"operation":"update","id":"`+goal.ID+`","title":" ","progress":"Three balls"}`)); err != nil {
		t.Fatal(err)
	}
	if got := store.Snapshot().Goals[0]; got.Title != title || got.Due != due || got.Progress != "Three balls" {
		t.Fatalf("goal after the update: %+v", got)
	}
	blank := ""
	if _, err := store.CreateGoal(GoalChange{Title: &blank}); err == nil {
		t.Fatal("made a goal without a title")
	}
}
