package tools

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/scheduled"
	"kami/internal/topics"
)

type anyChat struct{}

func (anyChat) EnsureTopicChat(context.Context, string, string, string) error { return nil }

const daily = `DTSTART;TZID=Europe/London:20990105T090000\nRRULE:FREQ=DAILY`

// openTasks has the real notes and schedules. It gives the chat of the topic Travel too.
func openTasks(t *testing.T) (tasks *scheduled.Tasks, travel string) {
	t.Helper()
	root := t.TempDir()
	schedules, err := schedule.NewHostService(schedule.FileStore{Path: filepath.Join(root, "schedule.json")},
		func(context.Context, string) error { return nil },
		func(context.Context, string, string) (string, error) {
			return "", errors.New("nothing is due in this test")
		})
	if err != nil {
		t.Fatal(err)
	}
	schedules.SetSessionCreator(func(context.Context, string) error { return nil })
	schedules.SetSessionTargetCheck(func(context.Context, string) error { return nil })
	folder := memory.NewFolder(filepath.Join(root, "memory"))
	service := topics.New(folder, filepath.Join(root, "topics.json"), anyChat{})
	if err := service.Prepare(t.Context()); err != nil {
		t.Fatal(err)
	}
	if tasks, err = scheduled.New(folder, service, schedules, root); err != nil {
		t.Fatal(err)
	}
	tasks.Main = func() string { return "main-chat" }
	if err := schedules.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(schedules.Close)
	topic, err := service.Get("travel")
	if err != nil {
		t.Fatal(err)
	}
	return tasks, topic.SessionID
}

type shownTask struct {
	Note, ID, Topic, Title, When, Schedule, Chat, Instructions, State, NextRun, Problem string
	AskFirst                                                                            bool
	OthersWithThisTitle                                                                 []string
}

func callTasks(t *testing.T, tool ScheduledTasks, input string, into any) {
	t.Helper()
	if !json.Valid(tool.Spec().Parameters) {
		t.Fatal("invalid tool schema")
	}
	result, err := tool.Execute(t.Context(), json.RawMessage(input))
	if err != nil {
		t.Fatalf("%s: %v", input, err)
	}
	if err := json.Unmarshal([]byte(result), into); err != nil {
		t.Fatalf("%s: %s, %v", input, result, err)
	}
}

func TestAChatManagesScheduledTasks(t *testing.T) {
	tasks, travel := openTasks(t)
	main := ScheduledTasks{Tasks: tasks, SessionID: "main-chat", CWD: "/work"}
	var made shownTask
	callTasks(t, main, `{"action":"set","title":"Pills","instructions":"Remind me of my pills.","rrule":"`+daily+`","ask_first":false}`, &made)
	if made.Note != "me/scheduled/pills.md" || made.Topic != "main" || made.Chat != "" || made.State != "active" || made.NextRun != "2099-01-05T09:00:00+00:00" {
		t.Fatalf("%+v", made)
	}
	inTopic := ScheduledTasks{Tasks: tasks, SessionID: travel}
	var fares shownTask
	callTasks(t, inTopic, `{"action":"set","title":"Fares","instructions":"Tell me when fares fall.","when":"news","ask_first":true}`, &fares)
	if fares.Note != "topics/travel/scheduled/fares.md" || fares.When != "news" || !fares.AskFirst {
		t.Fatalf("%+v", fares)
	}
	var moved shownTask
	callTasks(t, inTopic, `{"action":"set","task":"Pills","topic":"travel","instructions":"Remind me before I leave."}`, &moved)
	if moved.ID != made.ID || moved.Topic != "travel" || moved.Schedule != made.Schedule || moved.Instructions != "Remind me before I leave." {
		t.Fatalf("%+v", moved)
	}
	var paused, resumed shownTask
	callTasks(t, main, `{"action":"pause","task":"`+moved.Note+`"}`, &paused)
	callTasks(t, main, `{"action":"pause","task":"pills","paused":false}`, &resumed)
	if paused.State != "paused" || paused.NextRun != "" || resumed.State != "active" || resumed.NextRun == "" {
		t.Fatalf("%+v %+v", paused, resumed)
	}
	var list struct {
		Tasks []shownTask
		Done  int
	}
	callTasks(t, main, `{"action":"list"}`, &list)
	if len(list.Tasks) != 2 || list.Done != 0 {
		t.Fatalf("%+v", list)
	}
	callTasks(t, main, `{"action":"remove","task":"Fares"}`, &map[string]string{})
	callTasks(t, main, `{"action":"list"}`, &list)
	if len(list.Tasks) != 1 {
		t.Fatalf("%+v", list)
	}
}

func TestATaskInAnotherChat(t *testing.T) {
	tasks, _ := openTasks(t)
	side := ScheduledTasks{Tasks: tasks, SessionID: "side-chat", CWD: "/work", AgentPreset: "research"}
	var here, own, again shownTask
	callTasks(t, side, `{"action":"set","title":"Look","instructions":"Look at it.","rrule":"`+daily+`"}`, &here)
	callTasks(t, side, `{"action":"set","title":"Digest","instructions":"Sum up the day.","rrule":"`+daily+`","chat":"new"}`, &own)
	callTasks(t, side, `{"action":"set","title":"Look","instructions":"Look again.","when":"news"}`, &again)
	if here.Chat != "side-chat" || own.Chat != "new" || !slices.Equal(again.OthersWithThisTitle, []string{here.Note}) {
		t.Fatalf("%+v %+v %+v", here, own, again)
	}
	row, err := tasks.Row(own.ID)
	if err != nil || row.Target.Create == nil || row.Target.Create.CWD != "/work" || row.Target.Create.AgentPreset != "research" {
		t.Fatalf("%+v %v", row, err)
	}
	// A change of the words leaves the place alone, whichever chat makes it.
	var changed shownTask
	callTasks(t, ScheduledTasks{Tasks: tasks, SessionID: "main-chat"}, `{"action":"set","task":"`+here.Note+`","instructions":"Look twice."}`, &changed)
	if changed.Chat != "side-chat" {
		t.Fatalf("%+v", changed)
	}
}

func TestScheduledTasksSayWhatIsWrong(t *testing.T) {
	tasks, _ := openTasks(t)
	owner, helper := ScheduledTasks{Tasks: tasks, SessionID: "main-chat"}, ScheduledTasks{Tasks: tasks, SessionID: "main-chat", ReadOnly: true}
	for input, problem := range map[string]string{
		`{"action":"create"}`: "action must be one of list, set, pause, remove",
		`{"action":"set"}`:    "set needs title",
		`{"action":"pause"}`:  "pause needs task",
		`{"action":"set","title":"Pills","instructions":"Say so."}`:                                  "either times or news",
		`{"action":"set","title":"Pills","instructions":"Say so.","rrule":"every day"}`:              "DTSTART",
		`{"action":"set","title":"Pills","instructions":"Say so.","when":"news","topic":"nowhere"}`:  `no topic "nowhere"`,
		`{"action":"remove","task":"Nothing"}`:                                                       `no scheduled task "Nothing"`,
		`{"action":"set","title":"Pills","instructions":"Say so.","when":"news","chat":"side-chat"}`: "chat must be",
	} {
		if _, err := owner.Execute(t.Context(), json.RawMessage(input)); err == nil || !strings.Contains(err.Error(), problem) || strings.Contains(err.Error(), "schedule_") {
			t.Errorf("%s: %v", input, err)
		}
	}
	for _, action := range []string{"set", "pause", "remove"} {
		if err := helper.Validate(json.RawMessage(`{"action":"` + action + `","task":"Pills"}`)); err == nil || !strings.Contains(err.Error(), "only list") {
			t.Errorf("%s: %v", action, err)
		}
	}
	if spec := helper.Spec(); !spec.ParallelSafe || strings.Contains(string(spec.Parameters), "rrule") || strings.Contains(spec.Description, "\nset:") {
		t.Errorf("a helper is shown how to change tasks: %+v", spec)
	}
}
