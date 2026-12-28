package host

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"kami/harness/schedule"
	sessionformat "kami/harness/session"
	"kami/internal/activity"
	"kami/internal/approvals"
	"kami/internal/channels"
	"kami/internal/cliagents/tasks"
	"kami/internal/connectors"
	"kami/internal/mcpclient"
	"kami/plugin"
)

func newActivityLog(t *testing.T) *activityLog {
	t.Helper()
	log, err := activity.Open(filepath.Join(t.TempDir(), "activity.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = log.Close() })
	return &activityLog{Log: log, publish: func(string, any) {},
		tasks:     func() *tasks.Service { return nil },
		schedules: func(context.Context) (schedule.Document, error) { return schedule.Document{}, nil },
		chat:      func(_ context.Context, id string) (string, bool) { return "Garden", id != "gone" },
		connections: func() ([]connectors.Connection, error) {
			return []connectors.Connection{{ID: "gmail", Service: "gmail", Name: "Work mail"}}, nil
		}}
}

func (l *activityLog) all(t *testing.T) []activity.Entry {
	t.Helper()
	page := l.list().Read(t.Context(), activity.Newest, 50)
	if len(page.Missing) != 0 {
		t.Fatal(page.Missing)
	}
	return page.Entries
}

func TestTheListHasChangesAndAnswersOnce(t *testing.T) {
	f, l := newDeskFixture(t, "ok"), newActivityLog(t)
	l.approvals = f.Service
	task := uuid.NewString()
	l.made(connectors.Scope{Origin: approvals.Origin{Chat: "chat", Task: task}}, connectors.Connection{ID: "gmail", Service: "gmail", Name: "Gmail"}, "Label three mails", "POST …")
	l.made(connectors.Scope{Origin: approvals.Origin{Chat: "chat", Task: "app-1"}}, connectors.Connection{ID: "gmail"}, "A regular run", "")
	origin := approvals.Origin{Chat: "gone", Task: turnTask(3)}
	l.called(func(context.Context) approvals.Origin { return origin })(t.Context(), "notes", mcpclient.ToolDefinition{RawName: "create_page"}, json.RawMessage(`{"title":"Trip"}`))
	origin.Task = "app-1"
	l.called(func(context.Context) approvals.Origin { return origin })(t.Context(), "notes", mcpclient.ToolDefinition{RawName: "create_page"}, json.RawMessage(`{}`))
	r := f.ask("")
	if len(l.all(t)) != 2 {
		t.Fatal("a request that waits is something that Kami did:", l.all(t))
	}
	if _, err := f.Answer(r.ID, r.Hash, false); err != nil {
		t.Fatal(err)
	}
	got := map[string]activity.Entry{}
	for _, e := range l.all(t) {
		got[e.Title] = e
	}
	mail, page, asked := got["Label three mails"], got["Create page"], got["Send an email?"]
	if len(got) != 3 || mail.Name != "Work mail" || mail.Task != task || mail.ChatTitle != "Garden" || page.Chat != "" || page.Task != "" || page.Name != "notes" || asked.State != activity.Refused || asked.Detail != "" {
		t.Fatalf("%+v", got)
	}
	for _, want := range []struct{ id, detail string }{{mail.ID, "POST …"}, {page.ID, "create_page\n\n{\n  \"title\": \"Trip\"\n}"}, {asked.ID, "To: ann@example.com"}} {
		if e, err := l.list().Get(t.Context(), want.id); err != nil || e.Detail != want.detail {
			t.Errorf("%+v %v", e, err)
		}
	}
	waits := f.ask("")
	if _, err := l.list().Get(t.Context(), "approval:"+waits.ID); err != activity.ErrNotFound {
		t.Error(err)
	}
}

func reminder(t *testing.T, seq uint64, id string) sessionformat.Event {
	t.Helper()
	raw, _ := json.Marshal("[SCHEDULE REMINDER]\nThis is a scheduled message from the user\nschedule_id_json: \"" + id + "\"")
	var text string
	if err := json.Unmarshal(raw, &text); err != nil || len(schedule.Delivered(text)) != 1 {
		t.Fatal("this is not how a reminder looks any more", err)
	}
	return sessionformat.Event{Type: "user/message", Seq: seq, Data: json.RawMessage(`{"source":{"kind":"schedule"},"content":[{"type":"text","text":` + string(raw) + `}]}`)}
}

func TestScheduledWorkIsNotedOnceForEachTask(t *testing.T) {
	l := newActivityLog(t)
	l.schedules = func(context.Context) (schedule.Document, error) {
		return schedule.Document{Tasks: []schedule.Task{{Record: schedule.Record{ID: "a", Title: "Morning post"}}}}, nil
	}
	said := sessionformat.Event{Type: "assistant/message", Seq: 9, Data: json.RawMessage(`{"message":{"content":[{"type":"text","text":"Two drafts wait. Have a look."}]}}`)}
	end := func(reason string) sessionformat.Event {
		return sessionformat.Event{Type: "turn/end", Seq: 10, Data: json.RawMessage(`{"turn":4,"reason":` + reason + `}`)}
	}
	l.approvals = newDeskFixture(t, "ok").Service
	quiet := []sessionformat.Event{reminder(t, 5, "a"), end(`{"kind":"completed"}`)}
	l.scheduled(t.Context(), "quiet", quiet)
	both := []sessionformat.Event{reminder(t, 5, "a"), reminder(t, 6, "b"), said, end(`{"kind":"completed"}`)}
	for range 2 { // A Host that stopped can tell of a turn again.
		l.scheduled(t.Context(), "chat", both)
	}
	list := l.all(t)
	titles := []string{}
	for _, e := range list {
		titles = append(titles, e.Title)
		if e.Text != "Two drafts wait." || e.Seq != 9 || e.State != activity.Done {
			t.Errorf("%+v", e)
		}
	}
	slices.Sort(titles)
	if !slices.Equal(titles, []string{"Morning post", "Scheduled task"}) {
		t.Fatal(titles)
	}
	l.scheduled(t.Context(), "broken", []sessionformat.Event{reminder(t, 5, "a"), end(`{"kind":"failed","error":{"message":"No model answered"}}`)})
	l.scheduled(t.Context(), "stopped", []sessionformat.Event{reminder(t, 5, "a"), end(`{"kind":"aborted","reason":{"kind":"user"}}`)})
	states := map[string]string{}
	for _, e := range l.all(t) {
		states[e.Chat] = e.State + " " + e.Text
	}
	if states["broken"] != "failed No model answered" || states["stopped"] != "stopped " || states["quiet"] != "" {
		t.Fatal(states)
	}
}

func TestSitesAreNotedWithoutWhatWasTyped(t *testing.T) {
	l, folder := newActivityLog(t), t.TempDir()
	var err error
	if l.Log, err = activity.Open(filepath.Join(folder, "activity.sqlite")); err != nil {
		t.Fatal(err)
	}
	added := make(chan struct{}, 9)
	l.publish = func(string, any) { added <- struct{}{} }
	hub := plugin.NewStreamHub()
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); l.watch(ctx, hub) }()
	stop := hub.Register("one", plugin.StreamEvent{Plugin: "agent-browser", InstanceID: "i", Channel: "browser"}, nil)
	defer stop()
	say := func(session, event string) {
		hub.Publish("one", json.RawMessage(fmt.Sprintf(`{"type":"session.event","agentSessionId":"chat","browserSession":%q,"event":%s}`, session, event)))
		time.Sleep(2 * time.Millisecond) // As far apart as real ones, for a queue that is short.
	}
	const typed = `{"type":"command","action":"fill","params":{"selector":"#p","value":"hunter2"}}`
	// The reader may not be there yet when the first ones are published.
	for deadline := time.Now().Add(10 * time.Second); len(added) == 0; {
		if time.Now().After(deadline) {
			t.Fatal("nothing was noted")
		}
		say("a", `{"type":"url","url":"https://www.example.com/sign-in"}`)
		say("a", typed)
	}
	say("a", typed)
	say("b", `{"type":"command","action":"navigate","params":{"url":"http://localhost:5173/"}}`)
	say("b", typed)
	say("b", `{"type":"tabs","tabs":[{"url":"https://old.example.org/","active":false},{"url":"https://shop.example.org/","active":true}]}`)
	say("b", `{"type":"command","action":"getbylabel","params":{"subaction":"fill","value":"hunter2"}}`)
	say("b", `{"type":"command","action":"click","params":{}}`)
	for deadline := time.Now().Add(10 * time.Second); len(added) < 2 && time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
	}
	cancel()
	<-done
	list, err := l.Read(activity.Newest, 10)
	sites := []string{}
	for _, e := range list {
		sites = append(sites, e.Title)
	}
	slices.Sort(sites)
	if err != nil || !slices.Equal(sites, []string{"example.com", "shop.example.org"}) {
		t.Fatal(sites, err)
	}
	if err := l.Close(); err != nil { // So that everything is in the file.
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(folder, "*"))
	if len(files) == 0 {
		t.Fatal("there is no file")
	}
	for _, name := range files {
		if data, err := os.ReadFile(name); err != nil || strings.Contains(string(data), "hunter2") {
			t.Error(name, err)
		}
	}
}

func TestPermissionsAreWhatIsInForce(t *testing.T) {
	c := newConnected(t)
	app := c.installJob("")
	c.grant(app, `{"connections":["todoist"],"allowConnectionWrites":true}`)
	may := permissionsDesk{approvals: c.desk, connections: c.host.connectors.List, servers: c.servers.ListViews, registered: c.servers.RegisteredBy, apps: c.store,
		market: c.store.FromMarket, rules: func() ([]channels.Rule, error) { return nil, nil }}
	read := func() (rows []string) {
		t.Helper()
		list, err := may.list(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range list {
			rows = append(rows, p.Reach+" "+p.Kind+" "+p.ID)
		}
		return rows
	}
	want := []string{"free account diary", "free account notes", "free app " + app.ID, "asks server home", "asks server todoist", "asks account todoist"}
	got := read()
	slices.Sort(got[3:])
	slices.Sort(want[3:])
	slices.Sort(got[:3])
	slices.Sort(want[:3])
	if !slices.Equal(got, want) {
		t.Fatalf("%q\n%q", got, want)
	}
	reads := connectors.ReadOnly
	if _, err := c.host.connectors.Update(t.Context(), "diary", connectors.Input{Access: &reads}); err != nil {
		t.Fatal(err)
	}
	c.grant(app, `{}`)
	if got := read(); len(got) != 5 || got[0] != "free account notes" || got[4] != "reads account diary" {
		t.Fatal(got)
	}
}
