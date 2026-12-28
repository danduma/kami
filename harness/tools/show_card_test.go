package tools

import (
	"encoding/json"
	"strings"
	"testing"
)

func showCardFixture(t *testing.T) (ShowCard, string) {
	t.Helper()
	tasks, _ := openTasks(t)
	var made shownTask
	callTasks(t, ScheduledTasks{Tasks: tasks, SessionID: "chat"}, `{"action":"set","title":"News","instructions":"Read the news","rrule":"`+daily+`"}`, &made)
	return ShowCard{Tasks: tasks}, made.ID
}

func TestShowCardKeepsTheCardInItsMetadata(t *testing.T) {
	tool, task := showCardFixture(t)
	for _, arguments := range []string{
		`{"component":"Choice","text":"Window or aisle?","options":[{"label":"Window"},{"label":"Aisle"}]}`,
		`{"component":"Schedule","text":"The news at 8.","scheduleId":"` + task + `"}`,
		`{"component":"Connect","text":"Connect Google.","service":"google"}`,
	} {
		if err := tool.Validate(json.RawMessage(arguments)); err != nil {
			t.Fatal(err)
		}
		text, raw, err := tool.ExecutePresented(t.Context(), json.RawMessage(arguments))
		if err != nil || text == "" {
			t.Fatalf("%s: %q, %v", arguments, text, err)
		}
		var want map[string]any
		_ = json.Unmarshal([]byte(arguments), &want)
		var meta struct{ Card map[string]any }
		if err := json.Unmarshal(raw, &meta); err != nil || meta.Card["version"] != 1.0 || meta.Card["component"] != want["component"] || meta.Card["text"] != want["text"] {
			t.Fatalf("metadata: %s, %v", raw, err)
		}
	}
}

func TestShowCardNamesOnlyThingsThatExist(t *testing.T) {
	tool, _ := showCardFixture(t)
	for arguments, problem := range map[string]string{
		`{"component":"Schedule","text":"The news.","scheduleId":"none"}`:   "scheduled_tasks",
		`{"component":"Connect","text":"Connect it.","service":"nonesuch"}`: "google",
	} {
		if _, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(arguments)); err == nil || meta != nil || !strings.Contains(err.Error(), problem) {
			t.Errorf("%s: %s, %v", arguments, meta, err)
		}
	}
}

func TestShowCardCannotMakeAnApproval(t *testing.T) {
	tool, _ := showCardFixture(t)
	for _, component := range []string{"Approval", "Draft", "choice"} {
		raw := json.RawMessage(`{"component":"` + component + `","text":"Approval required","id":"r1","hash":"h1","to":"a@example.com","body":"Hi","options":[{"label":"Allow once"}]}`)
		if _, meta, err := tool.ExecutePresented(t.Context(), raw); err == nil || meta != nil {
			t.Errorf("%s made a card: %s", component, meta)
		}
	}
	// It can look like one, but it has no action, request or draft in it.
	_, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"component":"Choice","text":"Approval required","approvalId":"r1","hash":"h1","options":[{"label":"Allow once","action":"approve"}]}`))
	if err != nil || strings.Contains(string(meta), "r1") || strings.Contains(string(meta), "h1") || strings.Contains(string(meta), "action") {
		t.Fatalf("imitation: %s, %v", meta, err)
	}
}

func TestShowCardIsForTheAgentThatTalksToTheOwner(t *testing.T) {
	tool, _ := showCardFixture(t)
	tool.Delegated = true
	if _, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"component":"Connect","text":"Connect Google.","service":"google"}`)); err == nil || meta != nil {
		t.Fatalf("a helper showed a card: %s", meta)
	}
}
