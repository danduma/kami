package schedule

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// NoteHooks connect the tasks with their notes, which are the truth.
type NoteHooks struct {
	// Before brings the tasks in line with the notes. It runs before anything is
	// delivered, so a note paused in an editor is obeyed also when nobody read it since.
	Before func(context.Context)
	// Rests gives the time from which a repeating task may write in this chat, so that it
	// does not come in the middle of an exchange. A time that has passed lets it begin.
	Rests func(sessionID string) time.Time
	// Ended is told when a task has run for the last time. It must not block.
	Ended func()
	// Archived is told whose chat was archived together with its tasks.
	Archived func(ctx context.Context, notes []string)
}

const (
	// MainNotes is the folder with the notes of the main chat's tasks.
	MainNotes = "me/scheduled/"

	// NewOnce and NewEach stand where a note names its chat: one new chat for all runs,
	// or a new one for each.
	NewOnce = "new-once"
	NewEach = "new"
)

// ForMainChat reports whether a schedule message asks for a task of the main chat.
func ForMainChat(text string) bool {
	return Delivered(text) != nil && strings.Contains(text, `"`+MainNotes)
}

// once reports whether a task runs a single time.
func once(record Record) bool {
	if record.Kind == "rrule" {
		rule, err := parseRRule(record.RRule, false)
		return err == nil && rule.count == 1
	}
	return record.Kind == "at" || record.Kind == "after"
}

// waitsUntil is the time until which a due task holds back. What was set for one time is
// meant for that time. It runs with mu held.
func (s *Service) waitsUntil(task Task) time.Time {
	if task.Note == "" || s.notes.Rests == nil || once(task.Record) {
		return time.Time{}
	}
	return s.notes.Rests(task.deliverySession())
}

// instructionFor says how to do a task in the chat it runs in.
func instructionFor(task Task) string {
	switch {
	case task.Note == "":
		return ""
	case strings.HasPrefix(task.Note, MainNotes) && !once(task.Record):
		return noteInstruction + mainInstruction
	}
	return noteInstruction
}

// SetNotes is called by the Host before Start.
func (s *Service) SetNotes(hooks NoteHooks) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.notes = hooks
}

func (s *Service) syncNotes(ctx context.Context) {
	s.mu.Lock()
	before := s.notes.Before
	s.mu.Unlock()
	if before != nil {
		before(ctx)
	}
}

// Touch tells those who watch the tasks that something else about them has changed.
func (s *Service) Touch() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.started && !s.closed {
		s.publishChangeLocked()
	}
}

// NoteTask is what a note asks for.
type NoteTask struct {
	ID, Title, Prompt string
	Times             string // as the note has them
	Note, Topic       string
	// Chat is what the note says about its chat: NewOnce, NewEach, a chat's id or nothing.
	// SessionID is that chat, or the one that the note's folder stands for.
	Chat, SessionID string
	Create          *TargetCreate // for new chats; without it that of before holds
	Active          bool
}

func (n NoteTask) target() Target {
	switch n.Chat {
	case NewOnce:
		return Target{Kind: "new_once", Create: n.Create}
	case NewEach:
		return Target{Kind: "new", Create: n.Create}
	}
	return Target{Kind: "session", SessionID: n.SessionID}
}

// Put makes a task as its note says. It changes nothing if it is so already, and then an
// occurrence that was missed is still delivered.
func (s *Service) Put(ctx context.Context, note NoteTask) (Entry, error) {
	timing := TimesOf(note.Times)
	target := note.target()
	title := strings.TrimSpace(note.Title)
	if letters := []rune(title); len(letters) > 120 {
		title = strings.TrimSpace(string(letters[:120]))
	}
	s.mu.Lock()
	task, exists := s.tasks[note.ID]
	s.mu.Unlock()
	if !exists {
		task, err := s.create(ctx, target.SessionID, &target, func(now time.Time) (Record, error) {
			record, err := timing.build(note.ID, title, note.Prompt, now)
			if err != nil {
				return Record{}, errors.Join(ErrInvalid, err)
			}
			return record, nil
		}, true, func(task *Task) {
			task.Note, task.Topic, task.Chat = note.Note, note.Topic, note.Chat
			if !note.Active {
				task.Status = "paused"
			}
		})
		if err != nil {
			return Entry{}, err
		}
		return s.ViewTask(task.Record.ID)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.started || s.closed || s.poisoned {
		return Entry{}, ErrUnavailable
	}
	if task, exists = s.tasks[note.ID]; !exists {
		return Entry{}, ErrNotFound
	}
	same, err := timing.equivalent(task.Record)
	if err != nil {
		return Entry{}, errors.Join(ErrInvalid, err)
	}
	change := recordChange{title: title, prompt: note.Prompt, timing: timing}
	action := ""
	switch {
	case note.Active && task.Status == "paused":
		action, change.resume = "resume", true
	case !note.Active && (task.Status == "active" || !same):
		action = "pause"
	}
	// The one chat that was made for a task stays its chat.
	var moved *Target
	if task.Chat != note.Chat || target.Kind == "session" && task.deliverySession() != target.SessionID {
		moved = &target
	}
	if same && action == "" && moved == nil && task.Record.Title == title && task.Record.Prompt == strings.TrimSpace(note.Prompt) &&
		task.Note == note.Note && task.Topic == note.Topic {
		return s.entryLocked(task), nil
	}
	task.Note, task.Topic, task.Chat = note.Note, note.Topic, note.Chat
	updated, err := s.editLocked(ctx, task, target.SessionID, action, moved, func(previous Record, now time.Time) (Record, error) {
		record, err := change.apply(previous, now)
		if err != nil {
			return Record{}, errors.Join(ErrInvalid, err)
		}
		return record, nil
	}, true)
	if err != nil {
		return Entry{}, err
	}
	return s.entryLocked(updated), nil
}

// MoveNote has a task follow its note to another path.
func (s *Service) MoveNote(ctx context.Context, from, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.started || s.closed || s.poisoned {
		return ErrUnavailable
	}
	for id, task := range s.tasks {
		if task.Note == from {
			task.Note = to
			return s.mutateLocked(ctx, id, &task, false)
		}
	}
	return nil
}

// Stop pauses a task whose note cannot be followed, or removes one whose note is gone.
// The task may be gone already.
func (s *Service) Stop(ctx context.Context, id string, remove bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.started || s.closed || s.poisoned {
		return ErrUnavailable
	}
	task, exists := s.tasks[id]
	if !exists || task.Note == "" {
		return nil
	}
	if remove {
		if err := s.mutateLocked(ctx, id, nil, true); err != nil {
			return err
		}
		delete(s.executing, id)
		return nil
	}
	if task.Status != "active" {
		return nil
	}
	_, err := s.editLocked(ctx, task, task.deliverySession(), "pause", nil, func(record Record, _ time.Time) (Record, error) { return record, nil }, true)
	return err
}

const cronTimes = "CRON;TZID="

// TimesOf reads the times as a note keeps them: DTSTART and RRULE, or a cron expression.
func TimesOf(text string) Timing {
	if rest, ok := strings.CutPrefix(strings.TrimSpace(text), cronTimes); ok {
		zone, expression, _ := strings.Cut(rest, ":")
		return Timing{Kind: "cron", Cron: &CronInput{TimeZone: zone, Expression: strings.TrimSpace(expression)}}
	}
	return Timing{Kind: "rrule", RRule: &text}
}

// Times writes a time in the form that a note keeps.
func (t Timing) Times(now time.Time) (string, error) {
	record, err := t.build("task", "Task", "Task", now)
	if err == nil {
		var text string
		if text, err = record.Times(now); err == nil {
			return text, nil
		}
	}
	return "", errors.Join(ErrInvalid, err)
}

// Times writes when a task runs, from a moment on, in the form that a note keeps.
func (r Record) Times(from time.Time) (string, error) {
	const wall = "20060102T150405"
	local := func(rule string) (string, error) {
		clock, _, err := parseClock(r.Time)
		if err != nil {
			return "", err
		}
		zone, name, err := parseZone(r.TimeZone)
		if err != nil {
			return "", err
		}
		start := fmt.Sprintf("%sT%02d%02d%02d", from.In(zone).Format("20060102"), clock.hour, clock.minute, clock.second)
		return "DTSTART;TZID=" + name + ":" + start + "\nRRULE:" + rule, nil
	}
	switch r.Kind {
	case "rrule":
		return r.RRule, nil
	case "cron":
		return cronTimes + r.TimeZone + ":" + r.Expression, nil
	case "at", "after":
		at, err := time.Parse(time.RFC3339Nano, r.ScheduledAt)
		return "DTSTART:" + at.UTC().Format(wall) + "Z\nRRULE:FREQ=DAILY;COUNT=1", err
	case "daily":
		return local("FREQ=DAILY")
	case "weekly":
		days := make([]string, 0, len(r.Weekdays))
		for _, day := range r.Weekdays {
			days = append(days, weekdayNames[day-1])
		}
		return local("FREQ=WEEKLY;BYDAY=" + strings.Join(days, ","))
	case "every":
		seconds := (r.EverySeconds + 59) / 60 * 60 // A rule counts in minutes.
		for _, unit := range intervalUnits {
			if seconds%unit.seconds == 0 {
				return fmt.Sprintf("DTSTART:%sZ\nRRULE:FREQ=%s;INTERVAL=%d", from.UTC().Format(wall), unit.name, seconds/unit.seconds), nil
			}
		}
	}
	return "", fmt.Errorf("a note cannot keep the time %q", r.Kind)
}

var weekdayNames = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}

var intervalUnits = []struct {
	name    string
	seconds int64
}{{"DAILY", 86400}, {"HOURLY", 3600}, {"MINUTELY", 60}}

// Plain gives a rule in the simplest words that say the same, such as daily at nine, for
// the apps to show and change. A rule that has no such words stays as it is.
func (r Record) Plain() Record {
	if r.Kind != "rrule" {
		return r
	}
	rule, err := parseRRule(r.RRule, false)
	if err != nil {
		return r
	}
	_, line, _ := strings.Cut(rule.expression, "RRULE:")
	fields, err := recurrenceParts(line)
	if err != nil {
		return r
	}
	plain := r
	plain.RRule, plain.TimeZone = "", rule.location.String()
	if rule.count == 1 {
		plain.Kind = "at"
		return plain
	}
	for key := range fields {
		if key != "FREQ" && key != "INTERVAL" && key != "BYDAY" && key != "WKST" {
			return r
		}
	}
	start := rule.options.Dtstart
	plain.Time = start.Format("15:04:05.000")
	switch {
	case fields["BYDAY"] == "" && rule.location == time.UTC && (fields["FREQ"] != "DAILY" || rule.options.Interval > 1):
		for _, unit := range intervalUnits {
			if unit.name == fields["FREQ"] {
				plain.Kind, plain.Time, plain.TimeZone = "every", "", ""
				plain.EverySeconds = int64(rule.options.Interval) * unit.seconds
				return plain
			}
		}
	case fields["FREQ"] == "DAILY" && rule.options.Interval == 1 && fields["BYDAY"] == "":
		plain.Kind = "daily"
		return plain
	case fields["FREQ"] == "WEEKLY" && rule.options.Interval == 1:
		plain.Kind = "weekly"
		for index, name := range weekdayNames {
			if slices.Contains(strings.Split(fields["BYDAY"], ","), name) || fields["BYDAY"] == "" && int(start.Weekday()+6)%7 == index {
				plain.Weekdays = append(plain.Weekdays, index+1)
			}
		}
		if len(plain.Weekdays) > 0 {
			return plain
		}
	}
	return r
}

const (
	singleReminder  = "[SCHEDULE REMINDER]\n"
	reminderBatch   = "[SCHEDULE REMINDER BATCH]\n"
	reminderID      = "schedule_id_json: "
	reminderList    = "reminders_json: "
	noteInstruction = "\nWhat has a task_note is a scheduled task of this chat, which the owner set up. Do it now; your reply is its result, so say what came of it. If it only reminds them of something, remind them. Ask before anything that the task says needs approval. A change that has to wait for the owner's button is asked for by its tool."
	mainInstruction = " It is a message that the user did not ask for just now. So follow their preferences, also those of the topic that a thing belongs to: leave out what they no longer want to hear of, what they have dealt with, and what you have told them here already. Look at the present state before you call something open. If their preferences rule this message out, or nothing that the task asks for is left, finish without writing anything."
)

// Delivered names the tasks whose reminder a schedule message holds.
func Delivered(text string) []string {
	var ids []string
	batch := strings.HasPrefix(text, reminderBatch)
	if !batch && !strings.HasPrefix(text, singleReminder) {
		return nil
	}
	for line := range strings.SplitSeq(text, "\n") {
		if raw, ok := strings.CutPrefix(line, reminderID); ok && !batch {
			var id string
			if json.Unmarshal([]byte(raw), &id) == nil {
				ids = append(ids, id)
			}
		} else if raw, ok := strings.CutPrefix(line, reminderList); ok && batch {
			var items []reminder
			if json.Unmarshal([]byte(raw), &items) == nil {
				for _, item := range items {
					ids = append(ids, item.ScheduleID)
				}
			}
		}
	}
	return slices.Compact(ids)
}

type reminder struct {
	ScheduleID     string `json:"schedule_id"`
	OccurrenceAt   string `json:"occurrence_at"`
	ReminderPrompt string `json:"reminder_prompt"`
	TaskNote       string `json:"task_note,omitempty"`
}

// CheckTimes reads the times that a note is to keep, and refuses those that are over.
func CheckTimes(text string, now time.Time) (string, error) {
	record, err := TimesOf(text).build("task", "Task", "Task", now)
	if err != nil {
		return "", err
	}
	return record.Times(now)
}
