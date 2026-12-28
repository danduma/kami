package host

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/channels"
	"kami/internal/connectors"
	mcpconfig "kami/mcp"
)

// The owner allows a message of a scheduled task once and for all, finds that on the page of
// what Kami may do, and ends it there.
func TestAScheduledTaskMaySendToTheSamePeopleOnceTheOwnerSaysAlways(t *testing.T) {
	d := newPlannedDesk(t, scriptedModel(t, func(int, string) []any { return backgroundText("Noted.") }))
	none := func() []mcpconfig.ManagedServerView { return nil }
	d.desk.connections, d.desk.servers, d.desk.taskTitles = d.accounts.List, none, d.planned.Titles
	task := d.set(t, "Morning round", false)
	call := func(method, path, body string, want int) string {
		t.Helper()
		answer := httptest.NewRecorder()
		d.desk.handler().ServeHTTP(answer, httptest.NewRequest(method, path, strings.NewReader(body)))
		if answer.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, answer.Code, answer.Body)
		}
		return answer.Body.String()
	}
	ask := func(to string) approvals.Request {
		t.Helper()
		raw := base64.URLEncoding.EncodeToString([]byte("To: " + to + "\r\nSubject: Beds\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nThe beans need water."))
		body, _ := json.Marshal(map[string]string{"raw": raw})
		payload, _ := json.Marshal(map[string]any{"account": "lin@garden.example", "request": map[string]any{"Method": "POST", "URL": "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "Body": body}})
		r, err := d.desk.Create(approvals.Draft{Kind: "connection.request", Origin: approvals.Origin{Chat: "chat", Connection: "mail", Note: task.Note, Notes: []string{task.Note}, TaskIDs: d.planned.IDs([]string{task.Note})},
			Card: approvals.Card{Title: "Send a message?", Payload: payload}})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	first := ask("robin@garden.example")
	var waiting struct{ Approvals []waitingChange }
	if err := json.Unmarshal([]byte(call("GET", waitingPath, "", 200)), &waiting); err != nil {
		t.Fatal(err)
	}
	if len(waiting.Approvals) != 1 || waiting.Approvals[0].ID != first.ID {
		t.Fatalf("%+v", waiting)
	}
	shown := waiting.Approvals[0]
	if shown.Scheduled != "Morning round" || shown.Always != "robin@garden.example" || shown.Draft == nil || shown.Draft.Body != "The beans need water." || shown.Draft.Always != shown.Always || shown.Hash != first.Hash {
		t.Fatalf("%+v %+v", shown, shown.Draft)
	}
	if drafts, err := d.desk.drafts("chat"); err != nil || len(drafts) != 1 || drafts[0].Always != shown.Always || drafts[0].Scheduled != "Morning round" {
		t.Fatalf("%+v %v", drafts, err)
	}
	call("POST", approvals.Path+"/"+first.ID, `{"allow":true,"always":true,"hash":"`+first.Hash+`"}`, http.StatusOK)

	second := ask("robin@garden.example")
	if second.State != approvals.Allowed || second.AnsweredBy != approvals.ByStanding || !strings.Contains(outcomeText(approvals.Request{State: approvals.Done, AnsweredBy: second.AnsweredBy}), "every run") {
		t.Fatalf("%+v", second)
	}
	if other := ask("sam@garden.example"); other.State != approvals.Waiting {
		t.Fatalf("%+v", other)
	}

	store, err := apps.Open(filepath.Join(d.root, "apps.sqlite"), filepath.Join(d.root, "projects"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	may := permissionsDesk{approvals: d.desk.Service, connections: func() ([]connectors.Connection, error) { return nil, nil }, servers: none, apps: store, rules: func() ([]channels.Rule, error) { return nil, nil }, taskTitles: d.planned.Titles}
	list, err := may.list(t.Context())
	if err != nil || len(list) != 1 || list[0].Kind != "task" || list[0].Title != "Morning round" || list[0].Always != "robin@garden.example" || !list[0].Message || list[0].Reach != reachFree {
		t.Fatalf("%+v %v", list, err)
	}
	call("DELETE", approvals.Path+"/standing/"+list[0].ID, "", http.StatusOK)
	if list, err = may.list(t.Context()); err != nil || len(list) != 0 {
		t.Fatalf("%+v %v", list, err)
	}
	third := ask("robin@garden.example")
	if third.State != approvals.Waiting {
		t.Fatalf("%+v", third)
	}
	// A task that is gone has no later runs.
	if _, err := d.planned.Remove(t.Context(), "Morning round", "work", ""); err != nil {
		t.Fatal(err)
	}
	if held, err := d.desk.Held(third.ID); err != nil {
		t.Fatal(err)
	} else if name, always := d.desk.lastingWords(held); name != "" || always != "" {
		t.Fatal(name, always)
	}
}
