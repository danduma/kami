package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/harness/session"
	"kami/internal/hostruntime"
	"kami/internal/scheduled"
	"kami/internal/topics"
)

func TestScheduledTasksOverHTTP(t *testing.T) {
	root := t.TempDir()
	store := sessionformat.FileStore{Root: filepath.Join(root, "sessions"), ProjectCWD: root, Claim: (&sessionformat.ProcessClaims{}).Acquire}
	folder := memory.NewFolder(filepath.Join(root, "memory"))
	service := topics.New(folder, filepath.Join(root, "topics.json"), topicTestChats{store})
	schedules, err := schedule.NewHostService(schedule.FileStore{Path: filepath.Join(root, "schedule.json")},
		func(context.Context, string) error { return nil },
		func(context.Context, string, string) (string, error) {
			return "", errors.New("nothing is due in this test")
		})
	if err != nil {
		t.Fatal(err)
	}
	tasks, err := scheduled.New(folder, service, schedules, root)
	if err != nil {
		t.Fatal(err)
	}
	tasks.Main = func() string { return "main-chat" }
	if err := schedules.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(schedules.Close)
	topic, err := service.Create(t.Context(), "Marketing")
	if err != nil {
		t.Fatal(err)
	}
	handler := NewNativeHostHTTP(&hostruntime.NativeHost{Schedule: schedules}, NativeWorkerHTTPOptions{Topics: service, Scheduled: tasks})
	call := func(method, path, body string, want int, into any) {
		t.Helper()
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, httptest.NewRequest(method, "/v1/host/schedules"+path, strings.NewReader(body)))
		if out.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, out.Code, out.Body)
		}
		if into != nil {
			if err := json.Unmarshal(out.Body.Bytes(), into); err != nil {
				t.Fatal(err, out.Body)
			}
		}
	}
	list := func() []scheduled.Row {
		t.Helper()
		var page struct{ Tasks []scheduled.Row }
		call("GET", "", "", 200, &page)
		return page.Tasks
	}

	if rows := list(); rows == nil || len(rows) != 0 {
		t.Fatalf("%+v", rows)
	}
	var posts, news scheduled.Row
	call("POST", "", `{"title":"Draft posts","prompt":"Draft three posts.","timing":{"kind":"weekly","weekly":{"time":"09:00:00","time_zone":"Europe/London","weekdays":[1]}},"topic":"marketing","askFirst":true}`, 201, &posts)
	// Notes may have names in any language.
	call("POST", "", `{"title":"回复评论","prompt":"Draft an answer.","when":"news"}`, 201, &news)
	if posts.SessionID != topic.SessionID || posts.Topic != "marketing" || posts.When != "schedule" || !posts.AskFirst || posts.Record.Kind != "weekly" || posts.Record.ScheduledAt == "" || posts.Status != "active" {
		t.Fatalf("%+v", posts)
	}
	if news.SessionID != "main-chat" || news.When != "news" || news.Record.ScheduledAt != "" || news.Status != "active" {
		t.Fatalf("%+v", news)
	}
	rows := list()
	if len(rows) != 2 || !slices.ContainsFunc(rows, func(row scheduled.Row) bool { return row.Record.ID == posts.Record.ID }) {
		t.Fatalf("%+v", rows)
	}

	for _, row := range []scheduled.Row{posts, news} {
		for _, active := range []string{"false", "true", "false"} {
			var changed scheduled.Row
			call("PATCH", "/"+row.Record.ID, `{"action":"update","patch":{"active":`+active+`}}`, 200, &changed)
			if want := map[string]string{"true": "active", "false": "paused"}[active]; changed.Status != want || changed.Record.ID != row.Record.ID {
				t.Fatalf("%+v", changed)
			}
			call("GET", "/"+row.Record.ID, "", 200, &changed)
		}
		if data, err := os.ReadFile(filepath.Join(folder.Root(), filepath.FromSlash(row.Note))); err != nil || !strings.Contains(string(data), "paused") {
			t.Fatalf("%s %v", data, err)
		}
		call("DELETE", "/ended", "", 200, nil)
		var gone struct{ Deleted bool }
		call("PATCH", "/"+row.Record.ID, `{"action":"delete"}`, 200, &gone)
		if _, err := os.Stat(filepath.Join(folder.Root(), filepath.FromSlash(row.Note))); !gone.Deleted || !errors.Is(err, os.ErrNotExist) {
			t.Fatal("the note is still there", err)
		}
		call("PATCH", "/"+row.Record.ID, `{"action":"delete"}`, 404, nil)
		call("GET", "/"+row.Record.ID, "", 404, nil)
	}
	if _, err := schedules.ViewTask(posts.Record.ID); !errors.Is(err, schedule.ErrNotFound) {
		t.Fatal("the schedule outlived its note", err)
	}

	var problem struct{ Error, Detail string }
	call("POST", "", `{"title":"Late","prompt":"Say so.","timing":{"kind":"at","at":"2020-01-01T00:00:00Z"}}`, 400, &problem)
	if problem.Error != "schedule_input_invalid" || problem.Detail != "Schedule target must be in the future" {
		t.Fatalf("%+v", problem)
	}
	call("POST", "", `{"title":"Nowhere","prompt":"Say so.","when":"news","topic":"nowhere"}`, 400, nil)
	call("POST", "", `{"title":"Odd","prompt":"Say so.","duty":"x"}`, 400, nil)
	if rows := list(); len(rows) != 0 {
		t.Fatalf("%+v", rows)
	}
}
