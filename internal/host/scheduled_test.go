package host

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/memory"
	"kami/harness/schedule"
	sessionformat "kami/harness/session"
	"kami/internal/approvals"
	"kami/internal/board"
	"kami/internal/hostruntime"
	"kami/internal/scheduled"
	"kami/internal/topics"
)

// publishTool asks for the owner's button from the place that the Host works out, as
// the tools of a connected account do.
type publishTool struct {
	desk   *approvalDesk
	origin func() approvals.Origin
}

func (publishTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "publish", Description: "Publish a post.", Parameters: json.RawMessage(`{"type":"object"}`)}
}
func (publishTool) Validate(json.RawMessage) error { return nil }
func (t publishTool) Execute(context.Context, json.RawMessage) (string, error) {
	_, err := t.desk.Create(approvals.Draft{Kind: "publish", Origin: t.origin(), Card: approvals.Card{Title: "Publish the post?", Detail: "Hello"}})
	return approvals.WaitText, err
}

// The owner tells Kami in one chat; the work, the button and the result are in the topic's.
func TestAScheduledTaskRunsInItsTopicAndAsksThere(t *testing.T) {
	root, main := t.TempDir(), uuid.NewString()
	rule := "DTSTART:" + time.Now().UTC().Add(4*time.Second).Format("20060102T150405") + "Z\nRRULE:FREQ=WEEKLY"
	set, _ := json.Marshal(map[string]any{"action": "set", "topic": "work", "title": "Draft posts", "when": "schedule", "rrule": rule,
		"instructions": "Draft a post. Ask before publishing.", "ask_first": true})
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		text := string(body)
		last := func(part string) int { return strings.LastIndex(text, part) }
		answered := last(`"function_call_output"`)
		switch {
		case last("Kami made it") > answered:
			backgroundResponse(w, backgroundText("The post is out."))
		case last("[SCHEDULE REMINDER") > answered:
			backgroundResponse(w, backgroundCall("publish", map[string]string{}))
		case last("[SCHEDULE REMINDER") >= 0:
			backgroundResponse(w, backgroundText("The post waits for your button."))
		case answered >= 0:
			backgroundResponse(w, backgroundText("I will do that."))
		default:
			backgroundResponse(w, backgroundCall("scheduled_tasks", json.RawMessage(set)))
		}
	}))
	t.Cleanup(func() { backend.CloseClientConnections(); backend.Close() })
	f := newBackgroundFixture(t, root, main, backend.URL)
	pages, err := board.Open(filepath.Join(root, "board.json"))
	if err != nil {
		t.Fatal(err)
	}
	desk, err := openApprovals(filepath.Join(root, "approvals.sqlite"), f.native, pages)
	if err != nil {
		t.Fatal(err)
	}
	var made atomic.Int32
	desk.Register("publish", func(context.Context, approvals.Request) (string, error) { made.Add(1); return "Published.", nil })
	if err := desk.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = desk.Close(context.Background()) })

	folder := memory.NewFolder(filepath.Join(root, "memory"))
	service := topics.New(folder, filepath.Join(root, ".dsh", "storages", "topics.json"), topicChats{native: f.native, root: root, claim: (&sessionformat.ProcessClaims{}).Acquire})
	if err := service.Prepare(t.Context()); err != nil {
		t.Fatal(err)
	}
	f.native.Schedule.SetSessionTargetCheck(f.native.ValidateScheduleDestination)
	planned := openScheduled(t, folder, service, f.native.Schedule, root)
	build := f.native.Build
	f.native.Build = func(id string, resume bool) (*hostruntime.NativeRuntime, error) {
		runtime, err := build(id, resume)
		if err != nil {
			return nil, err
		}
		runtime.Factory.LocalToolSource = func(context.Context, string) ([]agent.Tool, error) {
			return []agent.Tool{publishTool{desk, func() approvals.Origin {
				origin := approvals.Origin{Chat: id}
				if paths := remindedTasks(planned, runtime.OpenTurnEvents()); len(paths) > 0 && planned.AskFirst(paths) {
					origin.Note = paths[0]
				}
				return origin
			}}}, nil
		}
		runtime.Factory.Tasks = planned
		runtime.TurnCommitted = func(events []sessionformat.Event) { recordTasks(planned, id, events) }
		return runtime, nil
	}

	asked := uuid.NewString()
	chat, err := f.native.Activate(f.ctx, asked, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := chat.SubmitText(f.ctx, "Draft a post every week."); err != nil {
		t.Fatal(err)
	}
	topic, err := service.Get("work")
	if err != nil {
		t.Fatal(err)
	}
	var waiting []approvals.Request
	waitBackground(t, func() bool { waiting, _ = desk.Waiting(); return len(waiting) == 1 })
	r := waiting[0]
	if r.Chat != topic.SessionID || r.Note != "topics/work/scheduled/draft-posts.md" || made.Load() != 0 {
		t.Fatalf("%+v, made %d times", r, made.Load())
	}
	result := func() *scheduled.Result {
		rows := ofTopic(t, planned, "work")
		if len(rows) != 1 {
			t.Fatal(rows)
		}
		return rows[0].Last
	}
	waitBackground(t, func() bool { return result() != nil })
	if last := result(); last.Outcome != "completed" || last.Text != "The post waits for your button." || last.SessionID != topic.SessionID || last.MessageID == "" {
		t.Fatalf("%+v", last)
	}
	for range 2 {
		if _, err := desk.Answer(r.ID, r.Hash, true); err != nil {
			t.Fatal(err)
		}
	}
	journal := func(id string) string {
		artifact, err := f.native.SessionArtifact(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(artifact.Events)
		return string(raw)
	}
	waitBackground(t, func() bool { return strings.Contains(journal(topic.SessionID), "The post is out.") })
	if made.Load() != 1 || strings.Contains(journal(asked), "SCHEDULE REMINDER") {
		t.Fatal("made", made.Load(), "times, or the task ran in the chat that set it")
	}
}

func TestAFailedTaskSaysSo(t *testing.T) {
	root, service := topicFixture(t)
	planned := scheduledFor(t, root, service)
	task, err := planned.Set(t.Context(), scheduled.Change{Topic: "work", Title: "Posts", When: "schedule", Instructions: "Draft.", Times: "DTSTART:20990105T090000Z\nRRULE:FREQ=WEEKLY"})
	if err != nil {
		t.Fatal(err)
	}
	message, _ := json.Marshal(map[string]any{"id": "m", "source": map[string]string{"kind": "schedule"},
		"content": []map[string]string{{"type": "text", "text": "[SCHEDULE REMINDER]\nThis is\nschedule_id_json: \"" + task.ID + "\"\n"}}})
	recordTasks(planned, "chat", []sessionformat.Event{{Type: "user/message", Data: message},
		{Type: "turn/end", Seq: 1, Data: json.RawMessage(`{"turn":1,"reason":{"kind":"error","error":{"message":"the model is not available"}}}`)}})
	rows := ofTopic(t, planned, "work")
	if rows[0].Last == nil || rows[0].Last.Outcome != "failed" || rows[0].Last.Error != "the model is not available" {
		t.Fatalf("%+v", rows)
	}
}

func TestOnlyTheOwnersChatIsOfferedStarters(t *testing.T) {
	root, service := topicFixture(t)
	planned := scheduledFor(t, root, service)
	create := json.RawMessage(`{"action":"create","starter":"marketing"}`)
	if _, err := topicTools(service, false, agentpreset.Selection{})[0].Execute(t.Context(), create); err == nil {
		t.Fatal("the background Agent used a starter")
	}
	tool := topicTools(service, true, agentpreset.Selection{})[0]
	out, err := tool.Execute(t.Context(), create)
	if err != nil || !strings.Contains(out, `"title":"Marketing"`) || !strings.Contains(out, `"suggestedTasks":[{"title":"Draft posts"`) {
		t.Fatal(out, err)
	}
	if rows := ofTopic(t, planned, "marketing"); len(rows) != 0 {
		t.Fatal("suggested tasks were turned on", rows)
	}
	for _, args := range []string{`{"action":"rename","name":"x"}`, `{"action":"set_duty","slug":"travel","title":"x"}`, `{"action":"list","starter":"marketing"}`} {
		if err := tool.(topicTool).Validate(json.RawMessage(args)); err == nil {
			t.Error("accepted", args)
		}
	}
}

func TestTheBackgroundAgentHearsOfTasksForNews(t *testing.T) {
	root, service := topicFixture(t)
	planned := scheduledFor(t, root, service)
	task, err := planned.Set(t.Context(), scheduled.Change{Topic: "travel", Title: "Fares", When: scheduled.OnNews, Instructions: "Tell me when fares fall."})
	if err != nil {
		t.Fatal(err)
	}
	if section, told := newsTasks(planned); !strings.Contains(section.Text, "Tell me when fares fall.") || !strings.Contains(section.Text, task.Note) || len(told) != 1 {
		t.Fatal(section.Text)
	}
	if _, err := planned.Pause(t.Context(), task.Note, true); err != nil {
		t.Fatal(err)
	}
	if section, told := newsTasks(planned); strings.Contains(section.Text, "fares fall") || len(told) != 0 {
		t.Fatal("a paused task reached the background Agent")
	}
}

// openScheduled is for a schedule service that starts later.
func openScheduled(t *testing.T, folder *memory.Folder, service *topics.Service, schedules *schedule.Service, root string) *scheduled.Tasks {
	t.Helper()
	planned, err := scheduled.New(folder, service, schedules, filepath.Join(root, ".dsh", "storages"))
	if err != nil {
		t.Fatal(err)
	}
	return planned
}

// scheduledFor is for the notes and topics of a topicFixture.
func scheduledFor(t *testing.T, root string, service *topics.Service) *scheduled.Tasks {
	t.Helper()
	f := newBackgroundFixture(t, t.TempDir(), uuid.NewString(), "http://127.0.0.1:1", false)
	return openScheduled(t, memory.NewFolder(filepath.Join(root, "memory")), service, f.native.Schedule, root)
}

func ofTopic(t *testing.T, planned *scheduled.Tasks, topic string) []scheduled.Task {
	t.Helper()
	all, err := planned.List(true)
	if err != nil {
		t.Fatal(err)
	}
	return slices.DeleteFunc(all, func(task scheduled.Task) bool { return task.Topic != topic })
}
