package host

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"slices"
	"strings"

	"github.com/google/uuid"

	"kami/harness/clock"
	"kami/harness/schedule"
	sessionformat "kami/harness/session"
	"kami/internal/activity"
	"kami/internal/approvals"
	"kami/internal/cliagents/tasks"
	"kami/internal/connectors"
	"kami/internal/mcpclient"
	"kami/plugin"
)

// activityLog notes what Kami did that no other part keeps, and lists it with what the
// others keep.
type activityLog struct {
	*activity.Log
	publish func(string, any)
	// Set before the Host serves requests.
	approvals   *approvals.Service
	lessons     *lessons
	tasks       func() *tasks.Service // nil without CLI agents
	connections func() ([]connectors.Connection, error)
	schedules   func(context.Context) (schedule.Document, error)
	// chat tells what a chat is called, and whether the owner can open it.
	chat func(ctx context.Context, id string) (title string, open bool)
}

// note never holds up the work itself: what cannot be saved goes to the Host's log.
func (l *activityLog) note(e activity.Entry) {
	added, err := l.Add(e)
	if err != nil {
		slog.Error("note what Kami did", "kind", e.Kind, "error", err)
	}
	if added {
		l.changed()
	}
}

func (l *activityLog) changed() { l.publish("activity.changed", struct{}{}) }

// ofAnApp tells whether the work is a regular run of an app. Those have their own list in
// the app, and would fill this one. The task of a page in a chat is the page's session.
func ofAnApp(origin approvals.Origin) bool { return strings.HasPrefix(origin.Task, "app-") }

// agentTask is the task of a CLI agent that asked for a change, and not a turn of a chat.
func agentTask(origin approvals.Origin) string {
	if uuid.Validate(origin.Task) == nil {
		return origin.Task
	}
	return ""
}

// made notes a change in an account that nobody was asked about.
func (l *activityLog) made(scope connectors.Scope, c connectors.Connection, title, detail string) {
	if ofAnApp(scope.Origin) {
		return
	}
	l.note(activity.Entry{ID: activity.NewID(activity.Change), Kind: activity.Change, Title: title, Detail: detail,
		Chat: scope.Origin.Chat, Task: agentTask(scope.Origin), Connection: c.ID, Service: c.Service, Name: c.Name})
}

// called notes the same for the tools of tool servers. origin is asked at every call.
func (l *activityLog) called(origin func(context.Context) approvals.Origin) mcpclient.Called {
	if l == nil {
		return nil
	}
	return func(ctx context.Context, server string, tool mcpclient.ToolDefinition, args json.RawMessage) {
		from := origin(ctx)
		if ofAnApp(from) {
			return
		}
		e := activity.Entry{ID: activity.NewID(activity.Change), Kind: activity.Change, Title: toolWords(tool.RawName), Chat: from.Chat, Task: agentTask(from), Connection: server, Name: server}
		var shown bytes.Buffer
		if json.Indent(&shown, args, "", "  ") == nil {
			e.Detail = activity.Clip(tool.RawName+"\n\n"+shown.String(), 12000)
		}
		l.named(&e)
		l.note(e)
	}
}

// toolWords writes the name of a tool as a person would: "create_page" is "Create page".
func toolWords(name string) string {
	words := strings.Fields(strings.NewReplacer("_", " ", "-", " ", ".", " ").Replace(name))
	if len(words) == 0 {
		return name
	}
	words[0] = strings.ToUpper(words[0][:1]) + words[0][1:]
	return strings.Join(words, " ")
}

// named fills in what an account is called now. One that was removed keeps what was saved.
func (l *activityLog) named(entries ...*activity.Entry) {
	if l.connections == nil || !slices.ContainsFunc(entries, func(e *activity.Entry) bool { return e.Connection != "" }) {
		return
	}
	list, err := l.connections()
	if err != nil {
		slog.Warn("read what the accounts are called", "error", err)
	}
	for _, e := range entries {
		if i := slices.IndexFunc(list, func(c connectors.Connection) bool { return c.ID == e.Connection }); i >= 0 {
			e.Service, e.Name = list[i].Service, list[i].Name
		} else if e.Name == "" {
			e.Name = e.Connection
		}
	}
}

// scheduled notes what came of the scheduled tasks that a turn was for. One that had
// nothing to say is left out, unless it failed.
func (l *activityLog) scheduled(ctx context.Context, chat string, events []sessionformat.Event) {
	type asked struct {
		seq uint64
		id  string
	}
	var all []asked
	for _, event := range events {
		text, ok := scheduleText(event)
		if !ok {
			continue
		}
		for _, id := range schedule.Delivered(text) {
			all = append(all, asked{event.Seq, id})
		}
	}
	if len(all) == 0 {
		return
	}
	outcome := outcomeOfTurn(events)
	if outcome.text == "" && outcome.end == "completed" {
		return
	}
	state, text := activity.Done, activity.Sentence(outcome.text)
	switch {
	case outcome.stopped:
		state = activity.Stopped
	case outcome.end != "completed":
		state = activity.Failed
		if text == "" {
			text = activity.Clip(outcome.failure, 200)
		}
	}
	titles := map[string]string{}
	if document, err := l.schedules(ctx); err != nil {
		slog.Warn("read what the scheduled tasks are called", "error", err)
	} else {
		for _, task := range document.Tasks {
			titles[task.Record.ID] = task.Record.Title
		}
	}
	for _, a := range all {
		title := titles[a.id]
		if title == "" {
			title = "Scheduled task"
		}
		l.note(activity.Entry{ID: activity.ID(activity.Scheduled, chat, fmt.Sprint(outcome.turn), fmt.Sprint(a.seq), a.id), Kind: activity.Scheduled,
			Title: title, Text: text, State: state, Chat: chat, Message: outcome.message, Seq: outcome.seq})
	}
}

// filling are the operations of the browser that put something into a page.
var filling = []string{"fill", "type", "keyboard_type", "keyboard_inserttext", "inserttext", "setvalue", "select", "multiselect", "check", "upload"}

// browserMessage is what the browser plugin says. Only the site's name is ever kept: what
// was typed can be a password.
type browserMessage struct {
	Type           string
	AgentSessionID string `json:"agentSessionId"`
	BrowserSession string `json:"browserSession"`
	Event          struct {
		Type, Action, URL string
		Params            struct{ URL, Subaction string }
		Tabs              []struct {
			URL    string
			Active bool
		}
	}
}

func (m browserMessage) fills() bool {
	action := m.Event.Action
	if strings.HasPrefix(action, "getby") || action == "nth" || action == "find" {
		action = m.Event.Params.Subaction
	}
	return m.Event.Type == "command" && slices.Contains(filling, action)
}

const browserChannel = "browser"

// watch notes the sites in which Kami filled something in, once a day for each chat. The
// stream leaves out messages for a reader that is slow, so nothing here waits for a disk.
func (l *activityLog) watch(ctx context.Context, streams *plugin.StreamHub) {
	events, stop := streams.Subscribe()
	defer stop()
	filled := make(chan activity.Entry, 64)
	saved := make(chan struct{})
	go func() {
		defer close(saved)
		for e := range filled {
			l.note(e)
		}
	}()
	defer func() { close(filled); <-saved }()
	pages := map[string]string{} // the address in each browser
	last := map[string]string{}  // the entry of each browser that was noted last
	for {
		var event plugin.StreamEvent
		select {
		case <-ctx.Done():
			return
		case event = <-events:
		}
		if event.Channel != browserChannel || bytes.Contains(event.Message[:min(len(event.Message), 400)], []byte(`"type":"frame"`)) {
			continue
		}
		var m browserMessage
		if json.Unmarshal(event.Message, &m) != nil {
			continue
		}
		browser := event.InstanceID + "/" + m.AgentSessionID + "/" + m.BrowserSession
		switch {
		case m.Type == "session.removed":
			delete(pages, browser)
			delete(last, browser)
		case m.Event.Type == "url" && m.Event.URL != "":
			pages[browser] = m.Event.URL
		case m.Event.Type == "command" && m.Event.Action == "navigate" && m.Event.Params.URL != "":
			pages[browser] = m.Event.Params.URL
		case m.Event.Type == "tabs":
			for _, tab := range m.Event.Tabs {
				if tab.Active {
					pages[browser] = tab.URL
				}
			}
		case m.fills():
			site := publicSite(pages[browser])
			if site == "" {
				continue
			}
			id := activity.ID(activity.Site, m.AgentSessionID, site, clock.Now().Format("2006-01-02"))
			if last[browser] == id {
				continue
			}
			last[browser] = id
			select {
			case filled <- activity.Entry{ID: id, Kind: activity.Site, Title: site, Chat: m.AgentSessionID}:
			default:
			}
		}
	}
}

// publicSite is the name of a site on the Internet. An app that an agent tries out on this
// computer is none.
func publicSite(address string) string {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" {
		return ""
	}
	name := strings.TrimPrefix(u.Hostname(), "www.")
	if net.ParseIP(name) != nil || !strings.Contains(name, ".") {
		return ""
	}
	return name
}

// list joins the log with what the other parts keep.
func (l *activityLog) list() *activity.List {
	return &activity.List{Place: l.place, Sources: []activity.Source{
		{Kinds: []string{activity.Task}, Read: l.finishedTasks},
		{Kinds: []string{activity.Approval}, Read: l.answered, Get: l.answeredOne},
		{Kinds: []string{activity.Scheduled, activity.Change, activity.Site},
			Read: func(_ context.Context, before activity.Cursor, limit int) ([]activity.Entry, error) {
				return l.Read(before, limit)
			},
			Get: func(_ context.Context, id string) (activity.Entry, error) { return l.Log.Get(id) }},
	}}
}

func (l *activityLog) finishedTasks(ctx context.Context, before activity.Cursor, limit int) ([]activity.Entry, error) {
	service := l.tasks()
	if service == nil {
		return nil, nil
	}
	finished, err := service.Finished(ctx)
	if err != nil {
		return nil, err
	}
	var out []activity.Entry
	for _, task := range finished {
		id, at := activity.Task+":"+task.ID, task.At.UnixMilli()
		if !before.Holds(at, id) {
			continue
		}
		e := activity.Entry{ID: id, Kind: activity.Task, At: at, Title: task.Description, Text: task.Answer, State: activity.Done,
			Chat: task.Parent, Task: task.ID, Job: task.Job, App: task.Place.App}
		if e.Title == "" {
			e.Title = task.Job
		}
		switch task.State {
		case "failed":
			e.State = activity.Failed
			if task.Failure != nil {
				e.Text = task.Failure.Message
			}
		case "cancelled":
			e.State = activity.Stopped
		}
		out = append(out, e)
	}
	slices.SortFunc(out, activity.Newer)
	out = out[:min(len(out), limit)]
	for i := range out {
		out[i].Text = activity.Sentence(out[i].Text)
	}
	return out, nil
}

func (l *activityLog) answered(_ context.Context, before activity.Cursor, limit int) ([]activity.Entry, error) {
	requests, err := l.approvals.Answered(before.At, before.Within(activity.Approval), limit)
	if err != nil {
		return nil, err
	}
	var out []activity.Entry
	for _, r := range requests {
		out = append(out, entryOf(r))
	}
	l.lessons.mark(out)
	return out, nil
}

func (l *activityLog) answeredOne(_ context.Context, id string) (activity.Entry, error) {
	r, err := l.approvals.Get(strings.TrimPrefix(id, activity.Approval+":"))
	if err == approvals.ErrNotFound || err == nil && (r.Over() == 0 || r.AnsweredBy == approvals.ByWithdrawal) {
		return activity.Entry{}, activity.ErrNotFound
	}
	e := entryOf(r)
	e.Detail = r.Detail // A request to forget has none any more.
	l.lessons.describe(&e)
	return e, err
}

func entryOf(r approvals.Request) activity.Entry {
	e := activity.Entry{ID: activity.Approval + ":" + r.ID, Kind: activity.Approval, At: r.Over(), Title: r.Title, Text: activity.Sentence(r.Reason),
		State: r.State, Chat: r.Chat, Task: agentTask(r.Origin), Connection: r.Connection}
	if r.AnsweredBy == approvals.ByPerson && r.Shared != nil {
		e.Person = r.Shared.Person
	}
	return e
}

// place says what the chats and accounts of a page are called now.
func (l *activityLog) place(ctx context.Context, entries []activity.Entry) {
	type chat struct {
		title string
		open  bool
	}
	known, named := map[string]chat{}, []*activity.Entry{}
	for i := range entries {
		e := &entries[i]
		named = append(named, e)
		if e.Chat == "" {
			continue
		}
		at, seen := known[e.Chat]
		if !seen {
			at.title, at.open = l.chat(ctx, e.Chat)
			known[e.Chat] = at
		}
		e.ChatTitle = at.title
		if !at.open {
			e.Chat, e.Message, e.Seq = "", "", 0
		}
	}
	l.named(named...)
}
