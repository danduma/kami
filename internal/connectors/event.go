package connectors

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"

	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

// eventsName is what clients know the permission to add and change events by.
const eventsName = "events"

// eventForms are the calls that change a calendar, with what they do to it.
var eventForms = []struct{ method, host, path, does string }{
	{"POST", "www.googleapis.com", "/calendar/v3/calendars/*/events", "add"},
	{"PATCH", "www.googleapis.com", "/calendar/v3/calendars/*/events/*", "change"},
	{"PUT", "www.googleapis.com", "/calendar/v3/calendars/*/events/*", "change"},
	{"DELETE", "www.googleapis.com", "/calendar/v3/calendars/*/events/*", "delete"},
	{"POST", "graph.microsoft.com", "/v1.0/me/events", "add"},
	{"POST", "graph.microsoft.com", "/v1.0/me/calendar/events", "add"},
	{"POST", "graph.microsoft.com", "/v1.0/me/calendars/*/events", "add"},
	{"PATCH", "graph.microsoft.com", "/v1.0/me/events/*", "change"},
	{"DELETE", "graph.microsoft.com", "/v1.0/me/events/*", "delete"},
	{"PATCH", "graph.microsoft.com", "/v1.0/me/calendars/*/events/*", "change"},
	{"DELETE", "graph.microsoft.com", "/v1.0/me/calendars/*/events/*", "delete"},
}

// eventFields are the fields of an entry that a card shows, or that matter to nobody else.
var eventFields = map[string][]string{
	"www.googleapis.com":  {"summary", "description", "location", "start", "end", "recurrence", "colorId", "reminders", "transparency", "attendees", "status"},
	"graph.microsoft.com": {"subject", "body", "location", "start", "end", "isAllDay", "recurrence", "categories", "importance", "isReminderOn", "reminderMinutesBeforeStart", "showAs", "attendees", "transactionId"},
}

// eventCall tells what a request does to a calendar, or "" for any other request.
func eventCall(in accounts.Request) (does string, u *url.URL, query url.Values) {
	u, err := url.Parse(in.URL)
	if err != nil {
		return "", nil, nil
	}
	query = u.Query()
	maps.Copy(query, in.Query)
	for _, form := range eventForms {
		if ok, _ := path.Match(form.path, u.EscapedPath()); ok && form.method == in.Method && form.host == u.Host {
			return form.does, u, query
		}
	}
	return "", u, query
}

// event reads what a request does to a calendar. A change or a deletion names only an
// identifier, so the entry is looked up first. Without it, the ordinary card is shown.
func (s *Service) event(ctx context.Context, c Connection, client *accounts.Client, in accounts.Request) (cards.Event, bool) {
	does, u, _ := eventCall(in)
	if does == "" || c.Method == website {
		return cards.Event{}, false
	}
	var before map[string]any
	if does != "add" {
		ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		at := *u
		at.RawQuery, at.Fragment = "", ""
		out, err := client.Do(ctx, accounts.Request{Method: "GET", URL: at.String()})
		if err != nil || out.Status != http.StatusOK || out.Truncated || json.Unmarshal(out.Body, &before) != nil {
			return cards.Event{}, false
		}
	}
	return readEvent(c.Account, in, before)
}

// readEvent reads a request together with the entry as it is now, if there is one.
func readEvent(account string, in accounts.Request, before map[string]any) (cards.Event, bool) {
	does, u, query := eventCall(in)
	fields := map[string]any{}
	if does == "" || len(in.Body) > 0 && json.Unmarshal(in.Body, &fields) != nil {
		return cards.Event{}, false
	}
	event := cards.Event{Does: does, Account: account}
	google := u.Host == "www.googleapis.com"
	facts := outlookFacts
	if google {
		facts = googleFacts
	}
	switch does {
	case "add":
		event.EventFacts = facts(fields, account)
	case "delete":
		event.EventFacts, event.More = facts(before, account), len(fields) > 0
	case "change":
		was := facts(before, account)
		event.Was = &was
		after := fields
		if in.Method == "PATCH" {
			after = merged(before, fields)
		}
		event.EventFacts = facts(after, account)
		was = inZone(was, event.Zone)
		if fields["status"] == "cancelled" {
			event.Does = "delete"
		}
	}
	for name, value := range fields {
		plain := name == "eventType" && value == "default" || name == "visibility" && value == "default"
		event.More = event.More || !plain && !slices.Contains(eventFields[u.Host], name)
	}
	mails := false
	for name := range query {
		switch value := query.Get(name); {
		case google && name == "sendUpdates":
			mails = mails || value != "none" && value != ""
		case google && name == "sendNotifications":
			mails = mails || value != "false" && value != ""
		case !accounts.OnlyShapes(name):
			event.More = true
		}
	}
	guests := len(event.Guests) > 0 || event.Was != nil && len(event.Was.Guests) > 0
	event.Told = guests && (mails || !google) // Outlook tells them by itself.
	return event, strings.TrimSpace(event.Title) != ""
}

// merged writes a change into an entry, as the services do.
func merged(before, change map[string]any) map[string]any {
	after := maps.Clone(before)
	if after == nil {
		after = map[string]any{}
	}
	for name, value := range change {
		inner, ok := value.(map[string]any)
		old, had := after[name].(map[string]any)
		switch {
		case value == nil:
			delete(after, name)
		// A new time of day replaces a whole day, and the other way round.
		case ok && had && name != "start" && name != "end":
			after[name] = merged(old, inner)
		default:
			after[name] = value
		}
	}
	return after
}

func fieldText(fields map[string]any, names ...string) string {
	for i, name := range names {
		if i == len(names)-1 {
			value, _ := fields[name].(string)
			return clip(strings.TrimSpace(value), 2000)
		}
		fields, _ = fields[name].(map[string]any)
	}
	return ""
}

func googleFacts(fields map[string]any, account string) cards.EventFacts {
	facts := cards.EventFacts{Title: fieldText(fields, "summary"), Place: fieldText(fields, "location"), Notes: fieldText(fields, "description"), Tentative: fieldText(fields, "status") == "tentative"}
	repeats, _ := fields["recurrence"].([]any)
	facts.Repeats = len(repeats) > 0
	facts.Guests = guests(fields, account, func(guest map[string]any) (name, address string) {
		return fieldText(guest, "displayName"), fieldText(guest, "email")
	})
	if day := fieldText(fields, "start", "date"); day != "" {
		facts.Start, facts.End = wholeDays(day, fieldText(fields, "end", "date"))
		return facts
	}
	between(&facts, fields)
	return facts
}

func outlookFacts(fields map[string]any, account string) cards.EventFacts {
	facts := cards.EventFacts{Title: fieldText(fields, "subject"), Place: fieldText(fields, "location", "displayName"), Tentative: fieldText(fields, "showAs") == "tentative"}
	if facts.Notes = fieldText(fields, "bodyPreview"); facts.Notes == "" || fieldText(fields, "body", "contentType") == "text" {
		facts.Notes = fieldText(fields, "body", "content")
	}
	facts.Repeats = fields["recurrence"] != nil
	facts.Guests = guests(fields, account, func(guest map[string]any) (name, address string) {
		return fieldText(guest, "emailAddress", "name"), fieldText(guest, "emailAddress", "address")
	})
	if whole, _ := fields["isAllDay"].(bool); whole {
		day := func(name string) string {
			at := fieldText(fields, name, "dateTime")
			return at[:min(len(at), len(time.DateOnly))]
		}
		facts.Start, facts.End = wholeDays(day("start"), day("end"))
		return facts
	}
	between(&facts, fields)
	// Outlook answers in UTC, whatever the entry was made in.
	return inZone(facts, fieldText(fields, "originalStartTimeZone"))
}

// guests names everybody but the owner and the rooms.
func guests(fields map[string]any, account string, read func(map[string]any) (name, address string)) []string {
	list, _ := fields["attendees"].([]any)
	var out []string
	for _, one := range list {
		guest, _ := one.(map[string]any)
		name, address := read(guest)
		if guest["self"] == true || guest["resource"] == true || address != "" && strings.EqualFold(address, account) {
			continue
		}
		switch {
		case name == "" || name == address:
			name = address
		case address != "":
			name += " <" + address + ">"
		}
		if name == "" {
			name = "?" // Somebody is invited, so the card must say so.
		}
		out = append(out, name)
	}
	return out
}

const wallMinutes = "2006-01-02T15:04"

// wallClock reads a time of a service. known is false for one whose place Kami does not know,
// such as "Pacific Standard Time": what a clock there shows can still be said, but not moved.
func wallClock(at, zone string) (t time.Time, place string, known bool) {
	loc, err := time.LoadLocation(zone)
	known = zone != "" && err == nil
	if t, err := time.Parse(time.RFC3339, at); err == nil {
		if known {
			return t.In(loc), zone, true
		}
		return t, "UTC" + strings.TrimSuffix(t.Format("-07:00"), "+00:00"), true
	}
	if !known {
		loc = time.UTC
	}
	t, err = time.ParseInLocation("2006-01-02T15:04:05.999999999", at, loc)
	return t, zone, known && err == nil
}

// between writes the start and the end of an entry, both as clocks show them where it starts.
func between(facts *cards.EventFacts, fields map[string]any) {
	start, zone, known := wallClock(fieldText(fields, "start", "dateTime"), fieldText(fields, "start", "timeZone"))
	if start.IsZero() {
		return
	}
	facts.Start, facts.Zone = start.Format(wallMinutes), zone
	end, _, both := wallClock(fieldText(fields, "end", "dateTime"), fieldText(fields, "end", "timeZone"))
	if known && both {
		end = end.In(start.Location())
	}
	if !end.IsZero() {
		facts.End = end.Format(wallMinutes)
	}
}

// inZone says the same times as clocks show them somewhere else, if both places are known.
func inZone(facts cards.EventFacts, zone string) cards.EventFacts {
	from, err := time.LoadLocation(facts.Zone)
	to, unknown := time.LoadLocation(zone)
	if err != nil || unknown != nil || zone == "" || facts.Zone == "" || zone == facts.Zone {
		return facts
	}
	for _, at := range []*string{&facts.Start, &facts.End} {
		if t, err := time.ParseInLocation(wallMinutes, *at, from); err == nil {
			*at = t.In(to).Format(wallMinutes)
			facts.Zone = zone
		}
	}
	return facts
}

// wholeDays gives the first and the last day. The services name the day after the last.
func wholeDays(first, after string) (string, string) {
	end, err := time.Parse(time.DateOnly, after)
	if err != nil {
		return first, first
	}
	return first, max(first, end.AddDate(0, 0, -1).Format(time.DateOnly))
}

// eventTitle asks the question, where clients have no words of their own for it.
func eventTitle(event cards.Event) string {
	return map[string]string{"add": "Add", "change": "Change", "delete": "Delete"}[event.Does] + " “" + clip(event.Title, 120) + "” " +
		map[string]string{"add": "to", "change": "in", "delete": "from"}[event.Does] + " your calendar"
}

// eventLines say the same as the card, for the phone app of an older version and for the agent.
func eventLines(event cards.Event) []string {
	when := func(facts cards.EventFacts) string {
		out := readableTime(facts.Start)
		if facts.End != "" && facts.End != facts.Start {
			end := readableTime(facts.End)
			if day, clock, ok := strings.Cut(end, ", "); ok && strings.HasPrefix(out, day+", ") {
				end = clock
			}
			out += " – " + end
		}
		if facts.Zone != "" && out != "" {
			out += " (" + facts.Zone + ")"
		}
		return out
	}
	was := cards.EventFacts{}
	if event.Was != nil {
		was = *event.Was
	}
	var lines []string
	add := func(label, now, before string) {
		if event.Was != nil && now != before && before != "" {
			now += "\n" + label + " before: " + before
		}
		if now != "" {
			lines = append(lines, label+": "+strings.TrimSpace(now))
		}
	}
	add("Event", event.Title, was.Title)
	add("When", when(event.EventFacts), when(was))
	add("Where", event.Place, was.Place)
	add("Guests", strings.Join(event.Guests, ", "), strings.Join(was.Guests, ", "))
	add("Notes", event.Notes, was.Notes)
	for _, one := range []struct {
		holds bool
		says  string
	}{{event.Repeats, "It repeats."}, {event.Tentative, "It is tentative."}, {event.Told, "The guests get a message about it."}} {
		if one.holds {
			lines = append(lines, one.says)
		}
	}
	return lines
}

func readableTime(at string) string {
	if t, err := time.Parse(wallMinutes, at); err == nil {
		return t.Format("Mon 2 Jan 2006, 15:04")
	}
	if t, err := time.Parse(time.DateOnly, at); err == nil {
		return t.Format("Mon 2 Jan 2006")
	}
	return at
}

// WaitingEvent returns the entry of a calendar that a request is about. r needs its Payload.
func WaitingEvent(r approvals.Request) (cards.Event, bool) {
	var held heldRequest
	if r.Kind != requestKind || json.Unmarshal(r.Payload, &held) != nil {
		return cards.Event{}, false
	}
	if held.Event != nil {
		return *held.Event, true
	}
	if does, _, _ := eventCall(held.Request); does != "add" { // One from before cards had events.
		return cards.Event{}, false
	}
	return readEvent(held.Account, held.Request, nil)
}

// lastingEvents: the owner can allow Kami to add and change events for good, as long as the card
// showed all of it and nobody else is concerned.
func lastingEvents(connection string, held heldRequest) (approvals.Lasting, bool) {
	event := held.Event
	if event == nil || !held.Lasts || event.Does == "delete" || event.More || len(event.Guests) > 0 || event.Was != nil && len(event.Was.Guests) > 0 {
		return approvals.Lasting{}, false
	}
	return approvals.Lasting{What: approvals.Same(eventsName, connection, held.Account), Name: eventsName, Everywhere: true}, true
}
