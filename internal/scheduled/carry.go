package scheduled

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/localstate"
)

// The names that things had before duties and scheduled tasks became one.
const (
	oldFolder    = "duties"
	oldType      = "Duty"
	oldResults   = "duties.json"
	scheduleFile = "schedule.json"
	scheduleCopy = "schedule.before-notes.json"

	plainTask = "task:" // before the id of a task that had no note
)

// CarryOver gives every task of before a note, and the duties their new place. A task
// keeps its id, its next time, its history and its result. It can stop anywhere and goes on
// at the next start, because every new path is written down before anything uses it. Call it
// before the schedules start.
func (t *Tasks) CarryOver(ctx context.Context, store schedule.Store) error {
	document, err := store.Load(ctx)
	if err != nil {
		return err
	}
	notes, err := t.folder.Notes()
	if notes == nil && err != nil {
		return err
	}
	planned, err := t.plan(document, notes)
	if err != nil {
		return err
	}
	if len(planned) > len(t.moved) {
		if err := t.copySchedule(); err != nil {
			return err
		}
		if err := t.save(movedFile, planned); err != nil {
			return err
		}
		t.moved = planned
	}
	stuck, err := t.moveDuties(ctx)
	failed := []error{err}
	changed := false
	for i := range document.Tasks {
		task := &document.Tasks[i]
		if task.Note != "" || stuck[task.Duty] {
			continue // A duty that is still in its old place rests until the next start.
		}
		if task.Duty != "" {
			task.Note, task.Duty = t.moved[task.Duty], ""
		} else if err := t.writeNote(ctx, task); err != nil {
			failed = append(failed, fmt.Errorf("give the task %q a note: %w", task.Record.Title, err))
			continue
		}
		changed = true
	}
	if changed {
		if err := store.Save(ctx, document); err != nil {
			return err
		}
		slog.Info("tasks.carried", "tasks", len(document.Tasks))
	}
	return errors.Join(append(failed, t.carryResults(), t.renewGuide())...)
}

// plan adds a new path for everything that has none yet.
func (t *Tasks) plan(document schedule.Document, notes []memory.Note) (map[string]string, error) {
	planned := maps.Clone(t.moved)
	add := func(key, base string) error {
		if planned[key] != "" {
			return nil
		}
		to, err := t.free(base, slices.Collect(maps.Values(planned)))
		if err == nil {
			planned[key] = to
		}
		return err
	}
	duty := func(old string) error {
		folder, name := path.Split(old)
		if path.Base(folder) != oldFolder {
			return nil
		}
		return add(old, path.Dir(path.Clean(folder))+"/"+memory.ScheduledFolder+"/"+strings.TrimSuffix(name, ".md"))
	}
	for _, note := range notes {
		if parts := strings.Split(note.Path, "/"); len(parts) == 3 && parts[0] == "me" || len(parts) == 4 && parts[0] == "topics" {
			if err := duty(note.Path); err != nil {
				return nil, err
			}
		}
	}
	for _, task := range document.Tasks {
		var err error
		switch {
		case task.Note != "":
		case task.Duty != "":
			err = duty(task.Duty)
		default:
			var topic string
			if topic, _, err = t.whereFrom(task); err == nil {
				err = add(plainTask+task.Record.ID, folderOf(topic)+"/"+memory.FileName(task.Record.Title))
			}
		}
		if err != nil {
			return nil, err
		}
	}
	return planned, nil
}

func (t *Tasks) copySchedule() error {
	to := filepath.Join(t.dir, scheduleCopy)
	if _, err := os.Stat(to); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	data, err := os.ReadFile(filepath.Join(t.dir, scheduleFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	return localstate.WritePrivate(to, data)
}

// moveDuties gives the notes of duties their new place, and names those that it could not
// move. One of them does not hold up the others.
func (t *Tasks) moveDuties(ctx context.Context) (stuck map[string]bool, err error) {
	stuck = map[string]bool{}
	var failed []error
	for _, from := range slices.Sorted(maps.Keys(t.moved)) {
		if strings.HasPrefix(from, plainTask) {
			continue
		}
		if err := t.moveDuty(ctx, from, t.moved[from]); err != nil {
			stuck[from] = true
			failed = append(failed, fmt.Errorf("move %s: %w", from, err))
		}
	}
	return stuck, errors.Join(failed...)
}

func (t *Tasks) moveDuty(ctx context.Context, from, to string) error {
	if _, err := t.folder.Read(from); err == nil {
		if _, err := t.folder.Read(to); err == nil {
			return nil // Somebody brought the old note back. It is no task any more.
		}
		if err := t.folder.Move(ctx, from, to); err != nil {
			if _, missing := t.folder.Read(to); missing != nil {
				return err
			}
			slog.Warn("correct the links to a moved task", "note", to, "error", err)
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if note, err := t.folder.Read(to); err == nil && note.Type == oldType && !note.Broken {
		if _, _, err := t.folder.Save(ctx, memory.Note{Path: to, Type: memory.ScheduledTask}, memory.Source{By: "kami"}); err != nil {
			return err
		}
	}
	// Only an empty folder can be removed.
	_ = os.Remove(filepath.Join(t.folder.Root(), filepath.FromSlash(path.Dir(from))))
	return nil
}

// whereFrom is the topic of a task that has no note, and what its note says about the chat.
func (t *Tasks) whereFrom(task schedule.Task) (topic, chat string, err error) {
	target := schedule.Target{Kind: "session", SessionID: task.SessionID}
	if task.Target != nil {
		target = *task.Target
	}
	if task.Topic != "" {
		if home, err := t.topics.Get(task.Topic); err == nil {
			topic, chat = home.Slug, chatIn(home, target.SessionID)
		}
	}
	if topic == "" {
		topic, chat = MainChat, target.SessionID
		if target.Kind == "session" {
			if home, inChat, err := t.placeOf(target.SessionID); err == nil {
				topic, chat = home.Slug, inChat
			} else if !errors.Is(err, fs.ErrNotExist) {
				return "", "", err
			}
		}
	}
	switch target.Kind {
	case "new_once":
		chat = schedule.NewOnce
	case "new":
		chat = schedule.NewEach
	}
	return topic, chat, nil
}

// writeNote gives a task its note, and the task the words that the note has.
func (t *Tasks) writeNote(ctx context.Context, task *schedule.Task) error {
	name := t.moved[plainTask+task.Record.ID]
	topic, chat, err := t.whereFrom(*task)
	if err != nil {
		return err
	}
	next, err := time.Parse(time.RFC3339Nano, task.Record.ScheduledAt)
	if err != nil {
		return err
	}
	times, err := task.Record.Times(next)
	if err != nil {
		return err
	}
	if _, err := t.folder.Read(name); errors.Is(err, fs.ErrNotExist) {
		note := memory.Note{Path: name, Type: memory.ScheduledTask, Title: task.Record.Title, Body: bodyOf(task.Record.Title, task.Record.Prompt),
			State: cmp.Or(map[string]string{"active": Active, "paused": Paused}[task.Status], Done)}
		fields := [][2]string{{keyWhen, OnSchedule}, {keySchedule, times}}
		if chat != "" {
			fields = append(fields, [2]string{keyChat, chat})
		}
		for _, field := range fields {
			if err := note.Set(field[0], field[1]); err != nil {
				return err
			}
		}
		if _, _, err := t.folder.Save(ctx, note, memory.Source{By: "kami"}); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	task.Note, task.Chat = name, chat
	if task.Topic = topic; topic == MainChat {
		task.Topic = ""
	}
	if task.Record.Kind != "rrule" && task.Record.Kind != "cron" {
		task.Record = schedule.Record{ID: task.Record.ID, Kind: "rrule", Title: task.Record.Title, Prompt: task.Record.Prompt,
			RRule: times, ScheduledAt: task.Record.ScheduledAt}
	}
	return nil
}

// carryResults takes the last results along. The old file stays as it is.
func (t *Tasks) carryResults() error {
	if _, err := os.Stat(filepath.Join(t.dir, resultsFile)); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	old := map[string]Result{}
	if err := t.load(oldResults, &old); err != nil || len(old) == 0 {
		return err
	}
	results := map[string]Result{}
	for from, result := range old {
		if to := t.moved[from]; to != "" {
			results[to] = result
		}
	}
	return t.saveResults(results)
}

// oldGuide is what the guide of the memory folder said about duties. The folder's copy is
// the owner's to change, so only these words are put right.
var oldGuide = [][2]string{
	{"| `me/duties/<subject>.md` | What Kami does in the main chat without being asked each time, such as a morning message |",
		"| `me/scheduled/<subject>.md` | What Kami does in the main chat at set times or when something comes in, such as a reminder or a morning message |"},
	{"| `topics/<topic>/duties/<subject>.md` | What Kami does there without being asked each time |",
		"| `topics/<topic>/scheduled/<subject>.md` | What Kami does there at set times or when something comes in |"},
	{"Commitment, Topic, Duty or Note.", "Commitment, Topic, Scheduled task or Note."},
	{"A duty is active or paused.", "A scheduled task is active, paused or done."},
	{"- A duty has `x-when`", "- A scheduled task has `x-when`"},
	{"  `set_duty`, `pause_duty` and `remove_duty` of the `topics` tool for these.", "  its tool `scheduled_tasks` for these. `x-chat` names a chat other than the one that the folder stands for."},
	{"or create new skills or duties.", "or create new skills or scheduled tasks."},
}

func (t *Tasks) renewGuide() error {
	name := filepath.Join(t.folder.Root(), "AGENTS.md")
	data, err := os.ReadFile(name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	text := string(data)
	for _, words := range oldGuide {
		text = strings.ReplaceAll(text, words[0], words[1])
	}
	if text == string(data) {
		return nil
	}
	return localstate.WritePrivate(name, []byte(text))
}
