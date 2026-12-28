package connectors

import (
	"net/url"
	"strings"
	"testing"

	"kami/internal/approvals"
)

// Only what is the same the next time can be allowed for every run of a scheduled task.
func TestWhatTheOwnerCanAllowForEveryRunOfAScheduledTask(t *testing.T) {
	d := newDesk(t)
	google := Connection{ID: "google", Service: "google", Name: "Google", Account: "me@example.com"}
	scope := mine("main")
	scope.Origin.TaskIDs = []string{"morning"}
	hold := func(kind string, payload any) approvals.Request {
		t.Helper()
		if _, err := d.hold(scope, google, kind, "", "", payload); err != nil {
			t.Fatal(err)
		}
		list, err := d.approvals.WaitingHeld()
		if err != nil || len(list) != 1 {
			t.Fatal(list, err)
		}
		if _, err := d.approvals.Answer(list[0].ID, list[0].Hash, false); err != nil {
			t.Fatal(err)
		}
		<-d.reports
		return list[0]
	}
	mail := func(headers string) (approvals.Lasting, bool) {
		t.Helper()
		return d.approvals.Lasting(hold(requestKind, draftOf(sendMail, mailBody(headers+"Content-Type: text/plain; charset=utf-8\r\n\r\nHello."))))
	}
	first, ok := mail("To: Ana <ana@example.com>\r\nCc: bo@example.com\r\nSubject: Monday\r\n")
	if !ok || !first.Message || !strings.Contains(first.Name, "Ana") || !strings.Contains(first.Name, "bo@example.com") {
		t.Fatal(first, ok)
	}
	if again, ok := mail("To: BO@example.com, ana@example.com\r\nSubject: Tuesday\r\n"); !ok || again.What != first.What {
		t.Fatal("the same people", again, ok)
	}
	if more, ok := mail("To: ana@example.com\r\nCc: bo@example.com\r\nBcc: eve@example.net\r\nSubject: Monday\r\n"); !ok || more.What == first.What {
		t.Fatal("one more person", more, ok)
	}
	pay := draftOf("https://api.example.com/pay", `{"amount":1}`)
	pay.Request.Query = url.Values{}
	for name, r := range map[string]approvals.Request{
		"another request": hold(requestKind, pay), "a tool": hold(toolKind, heldTool{Account: "me@example.com", Tool: "pay"}),
		"an action that does not say so": hold(actionKind, heldAction{Account: "me@example.com", Action: "pay"}),
	} {
		if found, ok := d.approvals.Lasting(r); ok {
			t.Errorf("%s: %+v", name, found)
		}
	}
}

func TestAnActionThatRepeatsIsAllowedOnceForAllRuns(t *testing.T) {
	d := newDesk(t)
	chatty(t, d, "one")
	ask := Ask
	if _, err := d.Add(t.Context(), Input{Service: "chatty", Values: map[string]string{"site": "http://192.168.1.20:8069", "token": "k"}, Access: &ask}); err != nil {
		t.Fatal(err)
	}
	scope := mine("main")
	scope.Origin.TaskIDs = []string{"morning"}
	run := func(input string) (string, approvals.Request) {
		t.Helper()
		out, err := action(t, d, scope, input)
		if err != nil {
			t.Fatal(err)
		}
		list, err := d.approvals.WaitingHeld()
		if err != nil {
			t.Fatal(err)
		}
		if len(list) == 0 {
			return out, approvals.Request{}
		}
		return out, list[0]
	}
	_, cleared := run(`{"connection":"chatty","action":"clear","input":{}}`)
	if found, ok := d.approvals.Lasting(cleared); ok {
		t.Fatal("something that deletes", found)
	}
	if _, err := d.approvals.Answer(cleared.ID, cleared.Hash, false); err != nil {
		t.Fatal(err)
	}
	<-d.reports
	_, r := run(`{"connection":"chatty","action":"water","input":{}}`)
	if found, ok := d.approvals.Lasting(r); !ok || !strings.HasPrefix(found.Name, "Water the beds in ") {
		t.Fatal(found, ok)
	}
	if _, err := d.approvals.AnswerAlways(r.ID, r.Hash, nil); err != nil {
		t.Fatal(err)
	}
	<-d.reports
	out, waits := run(`{"connection":"chatty","action":"water","input":{}}`)
	if waits.ID != "" || out == approvals.WaitText {
		t.Fatal(out, waits)
	}
	if done := <-d.reports; done.State != approvals.Done || done.AnsweredBy != approvals.ByStanding {
		t.Fatalf("%+v", done)
	}
	// An account that may only be read ends it.
	read := ReadOnly
	if _, err := d.Update(t.Context(), "chatty", Input{Access: &read}); err != nil {
		t.Fatal(err)
	}
	if list, err := d.approvals.Standing(); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
}
