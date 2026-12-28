package tools

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"kami/harness/agent"
	"kami/harness/schedule"
	"kami/internal/scheduled"
)

// ScheduledTasksName is the tool for everything that Kami does at set times or on news.
const ScheduledTasksName = "scheduled_tasks"

type ScheduledTasks struct {
	Tasks       *scheduled.Tasks
	SessionID   string // the chat that "this chat" means
	ReadOnly    bool   // for background work and helpers: only the owner's word in a chat changes a task
	CWD         string // of the new chats that a task opens
	AgentPreset string
}

const scheduledTasksText = `The user's scheduled tasks: what you do at set times or when something new comes in, without being asked each time. Examples: a reminder tomorrow at five, a short message every morning, three posts every Monday, telling them when fares fall. Each is a note in the memory folder, named by its path.
list: all tasks with their next run, last result and any problem. A problem means that the task does not run; put it right or tell the user. Those that are over are left out unless done is true.`

const setTasksText = `
set: makes a task, or changes the one named in task. For a new one give title, instructions and either rrule or when "news". To change one, give task and only what changes. Instructions say what to do and, in the user's words, what needs their approval first. A repeating task waits while the user is writing with you in its chat, and leaves out what they muted or have dealt with; a task for one time comes at that time.
It runs in this chat, and your reply there is its result. topic runs it in a topic's chat instead: use it for work that belongs to one of the user's topics. chat opens new chats for it.
pause: stops a task; with paused false it goes on. remove: deletes it. If the user tires of a message, change or pause its task.
Make, change, pause or remove a task only when the user says so. Before you make one, see with list whether it is there already.`

const taskRRule = `RFC 5545 in the user's time zone, exactly two lines: DTSTART (UTC Z or explicit IANA TZID), then RRULE. COUNT=1 is one time. MINUTELY, HOURLY, DAILY, WEEKLY, MONTHLY and YEARLY. Example: DTSTART;TZID=Europe/London:20270104T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO`

func (t ScheduledTasks) actions() []string {
	if t.ReadOnly {
		return []string{"list"}
	}
	return []string{"list", "set", "pause", "remove"}
}

func (t ScheduledTasks) Spec() agent.ToolSpec {
	text := scheduledTasksText
	word := func(text string) map[string]string { return map[string]string{"type": "string", "description": text} }
	flag := func(text string) map[string]string { return map[string]string{"type": "boolean", "description": text} }
	properties := map[string]any{
		"action": map[string]any{"type": "string", "enum": t.actions()},
		"done":   flag("list: show only the tasks that are over."),
	}
	if !t.ReadOnly {
		text += setTasksText
		properties["task"] = word("An existing task: its note, or its title. Needed by pause and remove, and by set to change one.")
		properties["title"] = word("set: short name of up to 120 characters.")
		properties["instructions"] = word("set: what to do each time, and what needs approval first.")
		properties["rrule"] = word("set: " + taskRRule)
		properties["when"] = map[string]any{"type": "string", "enum": []string{scheduled.OnSchedule, scheduled.OnNews}, "description": "set: news is for when mail, calendar or another source brings something that fits. Leave it out with rrule."}
		properties["topic"] = word("set: slug of the topic in whose chat it runs, from the topics tool, or main for the main chat. Leave it out for this chat.")
		properties["chat"] = map[string]any{"type": "string", "enum": []string{"this", "new_once", "new"}, "description": "set: new_once opens one new chat for it, new opens one each time. Leave it out otherwise."}
		properties["ask_first"] = flag("set: true if anything outside Kami needs approval. Then every change in an account that cannot be undone waits for the user's button.")
		properties["paused"] = flag("pause: false lets it go on. Default true.")
	}
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"action"}, "properties": properties})
	return agent.ToolSpec{Name: ScheduledTasksName, Description: text, Parameters: parameters, ParallelSafe: t.ReadOnly}
}

type scheduledTasksInput struct {
	Action       string `json:"action"`
	Done         bool   `json:"done"`
	Task         string `json:"task"`
	Title        string `json:"title"`
	Instructions string `json:"instructions"`
	RRule        string `json:"rrule"`
	When         string `json:"when"`
	Topic        string `json:"topic"`
	Chat         string `json:"chat"`
	AskFirst     *bool  `json:"ask_first"`
	Paused       *bool  `json:"paused"`
}

func (t ScheduledTasks) decode(raw json.RawMessage) (scheduledTasksInput, error) {
	var in scheduledTasksInput
	if err := decodeOneToolObject(raw, &in); err != nil {
		return in, err
	}
	allowed := false
	for _, action := range t.actions() {
		allowed = allowed || in.Action == action
	}
	in.Task, in.Title = strings.TrimSpace(in.Task), strings.TrimSpace(in.Title)
	switch {
	case !allowed && t.ReadOnly:
		return in, errors.New("only list is possible here; a chat with the user can change tasks")
	case !allowed:
		return in, fmt.Errorf("action must be one of %s", strings.Join(t.actions(), ", "))
	case (in.Action == "pause" || in.Action == "remove") && in.Task == "":
		return in, fmt.Errorf("%s needs task", in.Action)
	case in.Action == "set" && in.Task == "" && in.Title == "":
		return in, errors.New("set needs title, or task to change one")
	case in.Chat != "" && in.Chat != "this" && in.Chat != "new_once" && in.Chat != "new":
		return in, errors.New("chat must be this, new_once or new")
	}
	return in, nil
}

func (t ScheduledTasks) Validate(raw json.RawMessage) error { _, err := t.decode(raw); return err }

func (t ScheduledTasks) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	in, err := t.decode(raw)
	if err != nil {
		return "", err
	}
	if t.Tasks == nil {
		return "", schedule.ErrUnavailable
	}
	var result any
	switch in.Action {
	case "list":
		result, err = t.list(in.Done)
	case "set":
		result, err = t.set(ctx, in)
	case "pause":
		result, err = t.Tasks.Set(ctx, scheduled.Change{Task: in.Task, State: map[bool]string{true: scheduled.Paused, false: scheduled.Active}[in.Paused == nil || *in.Paused], From: t.SessionID})
	case "remove":
		var task scheduled.Task
		task, err = t.Tasks.Remove(ctx, in.Task, in.Topic, t.SessionID)
		result = map[string]string{"removed": task.Note, "title": task.Title}
	}
	if err != nil {
		return "", plainly(err)
	}
	data, err := json.Marshal(result)
	return string(data), err
}

// plainly takes the code for the apps off an error.
func plainly(err error) error {
	if errors.Is(err, schedule.ErrInvalid) {
		return errors.New(strings.TrimPrefix(err.Error(), schedule.ErrInvalid.Error()+"\n"))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, schedule.ErrNotFound) {
		return errors.New(strings.TrimPrefix(err.Error(), schedule.ErrNotFound.Error()+": ") + "; see list")
	}
	return err
}

func (t ScheduledTasks) list(done bool) (any, error) {
	tasks, err := t.Tasks.List(false)
	if err != nil {
		return nil, err
	}
	shown, over := []scheduled.Task{}, 0
	for _, task := range tasks {
		if task.State == scheduled.Done {
			over++
		}
		if (task.State == scheduled.Done) == done {
			shown = append(shown, task)
		}
	}
	return map[string]any{"tasks": shown, "done": over}, nil
}

func (t ScheduledTasks) set(ctx context.Context, in scheduledTasksInput) (any, error) {
	change := scheduled.Change{Task: in.Task, Title: in.Title, When: in.When, Times: in.RRule, Instructions: in.Instructions,
		AskFirst: in.AskFirst, Topic: in.Topic, By: "kami/" + ScheduledTasksName, From: t.SessionID}
	if in.Paused != nil {
		change.State = map[bool]string{true: scheduled.Paused, false: scheduled.Active}[*in.Paused]
	}
	switch {
	case in.Chat == "new_once" || in.Chat == "new":
		change.Chat = map[string]string{"new_once": schedule.NewOnce, "new": schedule.NewEach}[in.Chat]
		change.Create = &schedule.TargetCreate{CWD: t.CWD, AgentPreset: t.AgentPreset}
	case in.Topic == "" && (in.Task == "" || in.Chat == "this"):
		change.Chat = t.SessionID
	}
	task, err := t.Tasks.Set(ctx, change)
	if err != nil || in.Task != "" {
		return task, err
	}
	// A model that meant to change a task sees here that it has made another one.
	all, err := t.Tasks.List(false)
	if err != nil {
		return nil, err
	}
	var same []string
	for _, other := range all {
		if other.Note != task.Note && other.State != scheduled.Done && strings.EqualFold(other.Title, task.Title) {
			same = append(same, other.Note)
		}
	}
	return struct {
		scheduled.Task
		Same []string `json:"othersWithThisTitle,omitempty"`
	}{task, same}, nil
}
