package connectors

import (
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

const (
	googleEvents  = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
	outlookEvents = "https://graph.microsoft.com/v1.0/me/events"
	dinner        = `"start":{"dateTime":"2030-03-04T19:00:00+08:00","timeZone":"Asia/Singapore"},"end":{"dateTime":"2030-03-04T21:00:00+08:00","timeZone":"Asia/Singapore"}`
	lunchNow      = `{"id":"e","etag":"x","summary":"Lunch","status":"confirmed","location":"Harbour","start":{"dateTime":"2030-03-04T12:00:00+08:00","timeZone":"Asia/Singapore"},"end":{"dateTime":"2030-03-04T13:00:00+08:00","timeZone":"Asia/Singapore"}`
)

func TestAnEventIsReadAsTheOwnerWouldSayIt(t *testing.T) {
	facts := func(title, start, end, zone string) cards.EventFacts {
		return cards.EventFacts{Title: title, Start: start, End: end, Zone: zone}
	}
	for name, test := range map[string]struct {
		method, url, body, before string
		want                      func(e *cards.Event)
	}{
		"a tentative dinner": {"POST", googleEvents + "?sendUpdates=none&fields=id", `{"summary":"Dinner","description":"About seven","status":"tentative",` + dinner + `}`, "", func(e *cards.Event) {
			e.EventFacts = facts("Dinner", "2030-03-04T19:00", "2030-03-04T21:00", "Asia/Singapore")
			e.Notes, e.Tentative = "About seven", true
		}},
		"a time in another zone": {"POST", googleEvents, `{"summary":"Call","start":{"dateTime":"2030-03-04T11:00:00Z","timeZone":"Asia/Singapore"},"end":{"dateTime":"2030-03-04T12:00:00Z"}}`, "", func(e *cards.Event) {
			e.EventFacts = facts("Call", "2030-03-04T19:00", "2030-03-04T20:00", "Asia/Singapore")
		}},
		"only an offset": {"POST", googleEvents, `{"summary":"Call","start":{"dateTime":"2030-03-04T11:00:00+02:00"},"end":{"dateTime":"2030-03-04T12:00:00+02:00"}}`, "", func(e *cards.Event) {
			e.EventFacts = facts("Call", "2030-03-04T11:00", "2030-03-04T12:00", "UTC+02:00")
		}},
		"two whole days": {"POST", googleEvents, `{"summary":"Fair","start":{"date":"2030-03-04"},"end":{"date":"2030-03-06"},"recurrence":["RRULE:FREQ=YEARLY"]}`, "", func(e *cards.Event) {
			e.EventFacts = facts("Fair", "2030-03-04", "2030-03-05", "")
			e.Repeats = true
		}},
		"guests who are told": {"POST", googleEvents + "?sendUpdates=all", `{"summary":"Lunch",` + dinner + `,"attendees":[{"email":"bo@example.com","displayName":"Bo"},{"email":"ME@example.com"}]}`, "", func(e *cards.Event) {
			e.EventFacts = facts("Lunch", "2030-03-04T19:00", "2030-03-04T21:00", "Asia/Singapore")
			e.Guests, e.Told = []string{"Bo <bo@example.com>"}, true
		}},
		"something the card does not show": {"POST", googleEvents + "?conferenceDataVersion=1", `{"summary":"Lunch",` + dinner + `}`, "", func(e *cards.Event) {
			e.EventFacts, e.More = facts("Lunch", "2030-03-04T19:00", "2030-03-04T21:00", "Asia/Singapore"), true
		}},
		"a later end": {"PATCH", googleEvents + "/e", `{"end":{"dateTime":"2030-03-04T16:00:00+08:00"}}`, lunchNow + "}", func(e *cards.Event) {
			e.EventFacts = facts("Lunch", "2030-03-04T12:00", "2030-03-04T16:00", "Asia/Singapore")
			was := facts("Lunch", "2030-03-04T12:00", "2030-03-04T13:00", "Asia/Singapore")
			e.Place, was.Place, e.Was = "Harbour", "Harbour", &was
		}},
		"cancelled by a change": {"PATCH", googleEvents + "/e", `{"status":"cancelled"}`, lunchNow + "}", func(e *cards.Event) {
			e.Does, e.EventFacts = "delete", facts("Lunch", "2030-03-04T12:00", "2030-03-04T13:00", "Asia/Singapore")
			was := e.EventFacts
			e.Place, was.Place, e.Was = "Harbour", "Harbour", &was
		}},
		"a deletion": {"DELETE", googleEvents + "/e", "", lunchNow + `,"attendees":[{"email":"bo@example.com"}]}`, func(e *cards.Event) {
			e.EventFacts = facts("Lunch", "2030-03-04T12:00", "2030-03-04T13:00", "Asia/Singapore")
			e.Place, e.Guests = "Harbour", []string{"bo@example.com"}
		}},
		"Outlook tells guests by itself": {"PATCH", outlookEvents + "/1", `{"start":{"dateTime":"2030-03-04T20:00:00","timeZone":"Asia/Singapore"},"end":{"dateTime":"2030-03-04T21:00:00","timeZone":"Asia/Singapore"}}`,
			`{"subject":"Review","start":{"dateTime":"2030-03-04T11:00:00.0000000","timeZone":"UTC"},"end":{"dateTime":"2030-03-04T12:00:00.0000000","timeZone":"UTC"},"attendees":[{"emailAddress":{"address":"bo@example.com"}}]}`, func(e *cards.Event) {
				e.EventFacts = facts("Review", "2030-03-04T20:00", "2030-03-04T21:00", "Asia/Singapore")
				was := facts("Review", "2030-03-04T19:00", "2030-03-04T20:00", "Asia/Singapore")
				e.Guests, was.Guests, e.Was, e.Told = []string{"bo@example.com"}, []string{"bo@example.com"}, &was, true
			}},
	} {
		t.Run(name, func(t *testing.T) {
			var before map[string]any
			if test.before != "" {
				if err := json.Unmarshal([]byte(test.before), &before); err != nil {
					t.Fatal(err)
				}
			}
			got, ok := readEvent("me@example.com", accounts.Request{Method: test.method, URL: test.url, Body: []byte(test.body)}, before)
			want := cards.Event{Does: map[string]string{"POST": "add", "PATCH": "change", "DELETE": "delete"}[test.method], Account: "me@example.com"}
			test.want(&want)
			a, _ := json.Marshal(got)
			b, _ := json.Marshal(want)
			if !ok || string(a) != string(b) {
				t.Fatalf("%v\n got %s\nwant %s", ok, a, b)
			}
		})
	}
	for name, in := range map[string]accounts.Request{
		"no title":       {Method: "POST", URL: googleEvents, Body: []byte(`{` + dinner + `}`)},
		"another call":   {Method: "POST", URL: googleEvents + "/quickAdd?text=Lunch"},
		"somewhere else": {Method: "POST", URL: "https://example.com/calendar/v3/calendars/primary/events", Body: []byte(`{"summary":"Lunch"}`)},
		"not JSON":       {Method: "POST", URL: googleEvents, Body: []byte(`Lunch`)},
	} {
		if event, ok := readEvent("", in, nil); ok {
			t.Errorf("%s: %+v", name, event)
		}
	}
}

// calendarDesk is a Google calendar whose changes are put to the owner.
func calendarDesk(t *testing.T, access string) *deskFixture {
	t.Helper()
	d := newDesk(t)
	d.web.set(func(w http.ResponseWriter, r *http.Request) {
		d.mu.Lock()
		defer d.mu.Unlock()
		if r.Method == "GET" {
			if strings.HasSuffix(r.URL.Path, "/gone") {
				w.WriteHeader(404)
				return
			}
			_, _ = io.WriteString(w, lunchNow+"}")
			return
		}
		sent, _ := io.ReadAll(r.Body)
		d.changes = append(d.changes, strings.TrimSpace(r.Method+" "+string(sent)))
		_, _ = io.WriteString(w, `{"id":"7"}`)
	})
	if err := d.store.add(Connection{ID: "google", Service: "google", Method: App, Name: "Google", Account: "me@example.com", Access: access, Index: []string{}}); err != nil {
		t.Fatal(err)
	}
	if err := d.keepSession(t.Context(), "google", &accounts.Grant{Access: "a", Refresh: "r", Write: true}); err != nil {
		t.Fatal(err)
	}
	return d
}

func eventCallOf(method, address, body string) string {
	call := map[string]any{"connection": "google", "method": method, "url": address, "reason": "They asked"}
	if body != "" {
		call["body"] = json.RawMessage(body)
	}
	data, _ := json.Marshal(call)
	return string(data)
}

// The owner allowed changes, so an entry of their own is not asked about.
func TestAPrivateEventIsAddedWithoutAsking(t *testing.T) {
	d := calendarDesk(t, Ask)
	if out, err := d.call(t, mine("main"), eventCallOf("POST", googleEvents+"?sendUpdates=none&fields=id", `{"summary":"Dinner","status":"tentative",`+dinner+`}`)); err != nil || !strings.HasPrefix(out, "HTTP 200") {
		t.Fatal(out, err)
	}
	if len(d.sent()) != 1 {
		t.Fatal(d.sent())
	}
}

func TestEventsAreAskedAboutInPlainWords(t *testing.T) {
	d := calendarDesk(t, Ask)
	for _, test := range []struct{ method, address, body, title, line string }{
		{"POST", googleEvents + "?sendUpdates=all", `{"summary":"Dinner",` + dinner + `,"attendees":[{"email":"bo@example.com"}]}`, "Add “Dinner” to your calendar (me@example.com)?", "Guests: bo@example.com"},
		{"PATCH", googleEvents + "/e", `{"description":"Bring the plan"}`, "Change “Lunch” in your calendar (me@example.com)?", "Notes: Bring the plan"},
		{"DELETE", googleEvents + "/e", "", "Delete “Lunch” from your calendar (me@example.com)?", "When: Mon 4 Mar 2030, 12:00 – 13:00 (Asia/Singapore)"},
		// Nobody can tell which entry it is, so the ordinary card shows the request.
		{"DELETE", googleEvents + "/gone", "", "Make a change in Google (me@example.com)?", "Deletes: www.googleapis.com/calendar/v3/calendars/primary/events/gone"},
	} {
		r := d.ask(t, mine("main"), eventCallOf(test.method, test.address, test.body))
		plain, exact, split := strings.Cut(r.Detail, exactly)
		if r.Title != test.title || !strings.Contains(plain, test.line) || !split || !strings.HasPrefix(exact, test.method+" "+test.address) {
			t.Errorf("%s\n%s", r.Title, r.Detail)
		}
		held, err := d.approvals.Held(r.ID)
		if err != nil {
			t.Fatal(err)
		}
		if _, ok := WaitingEvent(held); ok == strings.HasSuffix(test.address, "/gone") {
			t.Error(test.address, ok)
		}
		if _, err := d.approvals.Answer(r.ID, r.Hash, false); err != nil {
			t.Fatal(err)
		}
		<-d.reports
	}
	if len(d.sent()) != 0 {
		t.Fatal(d.sent())
	}
}

// One tap ends the questions about the owner's own events, also where every change is asked about.
func TestTheOwnerAllowsEventsForGood(t *testing.T) {
	for _, access := range []string{ReadOnly, Ask} {
		d := calendarDesk(t, access)
		edit := eventCallOf("PATCH", googleEvents+"/e", `{"description":"Bring the plan"}`)
		r := d.ask(t, mine("main"), edit)
		if _, err := d.approvals.AnswerAlways(r.ID, r.Hash, nil); err != nil {
			t.Fatal(access, err)
		}
		d.reported(t, approvals.Done)
		worker := mine("another chat")
		worker.Unattended = true
		for _, args := range []string{edit, eventCallOf("POST", googleEvents, `{"summary":"Dinner",`+dinner+`}`)} {
			before := len(d.sent())
			if out, err := d.call(t, worker, args); err != nil || !strings.HasPrefix(out, "HTTP 200") || len(d.sent()) != before+1 {
				t.Fatal(access, out, err, d.sent())
			}
		}
		// What concerns others or cannot be undone, and work that has to ask, still waits.
		careful, reader, held := mine("main"), mine("main"), mine("main")
		careful.AskFirst, careful.Origin.AskFirst, reader.ReadOnly, held.HoldAll = true, true, true, true
		invite := eventCallOf("POST", googleEvents+"?sendUpdates=all", `{"summary":"Dinner",`+dinner+`,"attendees":[{"email":"bo@example.com"}]}`)
		for name, ask := range map[string]struct {
			scope Scope
			args  string
		}{
			"guests": {mine("main"), invite}, "a deletion": {mine("main"), eventCallOf("DELETE", googleEvents+"/e", "")},
			"more than the card says": {mine("main"), eventCallOf("PATCH", googleEvents+"/e", `{"description":"Plan","attachments":[]}`)},
			"a careful task":          {careful, edit}, "a chat that only reads": {reader, edit}, "all is held": {held, edit},
		} {
			before := len(d.sent())
			r := d.ask(t, ask.scope, ask.args)
			saved, err := d.approvals.Held(r.ID)
			if err != nil {
				t.Fatal(err)
			}
			if found, ok := d.approvals.Lasting(saved); ok {
				t.Errorf("%s could be allowed for good: %+v", name, found)
			}
			if _, err := d.approvals.Answer(r.ID, r.Hash, false); err != nil {
				t.Fatal(err)
			}
			if <-d.reports; len(d.sent()) != before {
				t.Fatal(name, d.sent())
			}
		}
	}
}

func TestPlainLinesSayAllOfARequest(t *testing.T) {
	in := accounts.Request{Method: "POST", URL: "https://api.example.com/tasks?list=home&fields=id", Header: http.Header{"Content-Type": {"application/json"}, "Dropbox-Api-Arg": {"to"}},
		Body: []byte(`{"content":"Buy milk","labels":["a","b"],"due":{"date":"2030-03-04","n":10000000},"steps":[{"text":"Go"},{"text":"Pay"}],"owner":null}`)}
	want := []string{"Sends to: api.example.com/tasks", "list: home", "Dropbox-Api-Arg: to", "content: Buy milk", "due › date: 2030-03-04", "due › n: 10000000", "labels: a, b", "owner: (empties it)", "steps 1 › text: Go", "steps 2 › text: Pay"}
	if got := plainRequest(apiArgs{}, in); !slices.Equal(got, want) {
		t.Fatalf("%q", got)
	}
}
