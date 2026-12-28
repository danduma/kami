package scheduled

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"kami/harness/clock"
	"kami/harness/failure"
	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/topics"
)

// Tasks keeps the schedule of every task as its note says.
type Tasks struct {
	folder    *memory.Folder
	topics    *topics.Service
	schedules *schedule.Service
	dir       string // for the results and for what the carry-over moved

	// The Host sets these before the schedules start; without Main there are no tasks of
	// the main chat. Main gives that chat, Refresh brings the connected accounts up to date
	// before one of its tasks runs, and Rests is as in schedule.NoteHooks.
	Main    func() string
	Refresh func(context.Context)
	Rests   func(sessionID string) time.Time

	syncing sync.Mutex // one comparison or move of notes at a time
	wake    chan func()

	mu       sync.Mutex // the rest; nothing else is locked or called while it is held
	paths    map[string]string
	problems map[string]string
	results  map[string]Result
	seen     map[string]Task                   // as the notes were when they were last compared
	creates  map[string]*schedule.TargetCreate // for the new chats of tasks that are not made yet
	moved    map[string]string                 // what the carry-over gave another path
}

const (
	resultsFile = "scheduled-results.json"
	movedFile   = "scheduled-moved.json"
)

// New connects the notes with the schedules, and keeps its files in dir. Call it before
// the schedules start.
func New(folder *memory.Folder, service *topics.Service, schedules *schedule.Service, dir string) (*Tasks, error) {
	t := &Tasks{folder: folder, topics: service, schedules: schedules, dir: dir, wake: make(chan func(), 1),
		paths: map[string]string{}, problems: map[string]string{}, results: map[string]Result{}, seen: map[string]Task{},
		creates: map[string]*schedule.TargetCreate{}, moved: map[string]string{}}
	for name, into := range map[string]any{resultsFile: &t.results, movedFile: &t.moved} {
		if err := t.load(name, into); err != nil {
			return nil, err
		}
	}
	folder.Changed = t.changed
	schedules.SetNotes(schedule.NoteHooks{
		Before: func(ctx context.Context) {
			if err := t.Sync(ctx); err != nil && ctx.Err() == nil {
				slog.Error("bring the scheduled tasks in line with their notes", "error", err)
			}
			t.refreshForMain(ctx)
		},
		Rests: t.rests,
		Ended: t.changed,
		Archived: func(ctx context.Context, notes []string) {
			for _, note := range notes {
				if _, err := t.folder.Forget(ctx, note, nil); err != nil {
					slog.Error("remove the task of an archived chat", "note", note, "error", err)
				}
			}
		},
	})
	return t, nil
}

func (t *Tasks) load(name string, into any) error {
	data, err := os.ReadFile(filepath.Join(t.dir, name))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err == nil {
		err = json.Unmarshal(data, into)
	}
	if err != nil {
		return fmt.Errorf("read %s: %w", name, err)
	}
	return nil
}

func (t *Tasks) rests(sessionID string) time.Time {
	if t.Rests == nil {
		return time.Time{}
	}
	return t.Rests(sessionID)
}

// refreshForMain runs before what is due is delivered. A message in the main chat must not
// tell of something that the owner has dealt with since the last look at their accounts.
func (t *Tasks) refreshForMain(ctx context.Context) {
	if t.Refresh == nil || t.Main == nil {
		return
	}
	catalog, err := t.schedules.Catalog()
	if err != nil {
		return // The delivery finds the same.
	}
	now, main := clock.Now(), t.Main()
	if slices.ContainsFunc(catalog, func(entry schedule.Entry) bool {
		at, err := time.Parse(time.RFC3339Nano, entry.Record.ScheduledAt)
		return entry.SessionID == main && strings.HasPrefix(entry.Note, schedule.MainNotes) && entry.Status == "active" &&
			entry.Record.Plain().Kind != "at" && err == nil && !at.After(now) && !t.rests(main).After(now)
	}) {
		t.Refresh(ctx)
	}
}

// changed runs while the memory folder or the schedules are locked. Simulated time waits
// for the work.
func (t *Tasks) changed() {
	release := clock.Hold()
	select {
	case t.wake <- release:
	default:
		release()
	}
}

// Run follows changes of the notes, by whoever makes them, until the context ends.
func (t *Tasks) Run(ctx context.Context) {
	t.changed()
	var again <-chan time.Time
	for {
		release := func() {}
		select {
		case <-ctx.Done():
			return
		case release = <-t.wake:
		case <-again:
		}
		again = nil
		if err := t.Sync(ctx); err != nil && ctx.Err() == nil {
			slog.Error("bring the scheduled tasks in line with their notes", "error", err)
			failure.Report(ctx, err, "bringing the scheduled tasks in line with their notes")
			again = time.After(time.Minute) // The disk may take writes again.
		}
		release()
	}
}

// identify gives an id to every task whose note has none, or has that of another one because
// somebody copied it. The schedules say which of two notes had it first.
func (t *Tasks) identify(ctx context.Context, tasks []Task, schedules map[string]string) (failed []error) {
	t.mu.Lock()
	before := map[string]string{}
	for path, task := range t.seen {
		before[task.ID] = path
	}
	t.mu.Unlock()
	maps.Copy(before, schedules)
	of := map[string]string{} // ids of schedules, by note
	for id, path := range schedules {
		of[path] = id
	}
	first := map[string]string{} // the note that keeps an id
	for _, task := range tasks {
		if _, taken := first[task.ID]; task.ID != "" && (!taken || before[task.ID] == task.Note) {
			first[task.ID] = task.Note
		}
	}
	for i := range tasks {
		task := &tasks[i]
		if first[task.ID] == task.Note && task.ID != "" {
			continue
		}
		copied := task.ID != ""
		task.ID = of[task.Note] // It has a schedule since before notes had ids.
		if _, taken := first[task.ID]; copied || taken || task.ID == "" {
			task.ID = uuid.NewString()
		}
		first[task.ID] = task.Note
		if note, err := t.folder.Read(task.Note); err != nil || note.Broken {
			task.ID = cmp.Or(of[task.Note], provisionalID(task.Note)) // Its problem says so.
			continue
		}
		note := memory.Note{Path: task.Note}
		err := note.Set(keyID, task.ID)
		if err == nil {
			_, _, err = t.folder.Save(ctx, note, memory.Source{By: "kami"})
		}
		if err != nil {
			failed = append(failed, fmt.Errorf("give %s an id: %w", task.Note, err))
			task.ID = cmp.Or(of[task.Note], provisionalID(task.Note))
		}
	}
	return failed
}

// Sync creates, changes, pauses or removes the schedule of each task to match its note.
// What is wrong with one note is kept as its problem and does not hold up the others.
func (t *Tasks) Sync(ctx context.Context) error {
	t.syncing.Lock()
	defer t.syncing.Unlock()
	tasks, places, complete, err := t.read()
	if err != nil {
		return err
	}
	catalog, err := t.schedules.Catalog()
	if err != nil {
		return err
	}
	notes := map[string]string{} // of the schedules that are there, by id
	for _, entry := range catalog {
		if entry.Note != "" {
			notes[entry.Record.ID] = entry.Note
		}
	}
	paths, problems, seen := map[string]string{}, map[string]string{}, map[string]Task{}
	var ended []string
	failed := t.identify(ctx, tasks, notes)
	wanted := map[string]bool{}
	for _, task := range tasks {
		wanted[task.ID] = task.When != OnNews || task.Problem != ""
	}
	for id := range notes {
		// A note may be missing only because the folder could not be read as a whole.
		if wanted[id] || !complete {
			continue
		}
		if err := t.schedules.Stop(ctx, id, true); err != nil {
			failed = append(failed, err)
		}
	}
	t.mu.Lock()
	creates := maps.Clone(t.creates)
	t.mu.Unlock()
	for _, task := range tasks {
		seen[task.Note] = task
		if task.When == OnNews && task.Problem == "" {
			continue
		}
		id := task.ID
		_, exists := notes[id]
		paths[id] = task.Note
		if task.State == Done && !exists {
			continue // What is over needs no schedule.
		}
		topic, label := places[task.Topic], task.Topic
		if label == MainChat {
			label = ""
		}
		chat := topic.SessionID
		if task.Chat != "" && task.Chat != schedule.NewOnce && task.Chat != schedule.NewEach {
			chat = task.Chat
			if task.Problem == "" && task.State == Active && t.schedules.CheckChat(ctx, chat) != nil {
				task.Problem = "Its chat is gone or in the archive."
			}
		}
		if task.Problem != "" {
			problems[task.Note] = task.Problem
			// Its history stays, for when the note can be followed again.
			if err := t.schedules.Stop(ctx, id, false); err != nil {
				failed = append(failed, err)
			}
			continue
		}
		entry, err := t.schedules.Put(ctx, schedule.NoteTask{ID: id, Note: task.Note, Topic: label, Chat: task.Chat, SessionID: chat, Create: creates[task.Note],
			Title: task.Title, Prompt: task.Instructions, Times: task.Times, Active: task.State == Active && !topic.Archived})
		switch {
		case errors.Is(err, schedule.ErrUnavailable), ctx.Err() != nil:
			return errors.Join(err, ctx.Err())
		case err != nil:
			problems[task.Note] = strings.TrimPrefix(err.Error(), schedule.ErrInvalid.Error()+"\n")
			if !errors.Is(err, schedule.ErrInvalid) {
				failed = append(failed, fmt.Errorf("schedule of %s: %w", task.Note, err))
			}
			// A schedule that no longer says what the note says must not run.
			if err := t.schedules.Stop(ctx, id, false); err != nil {
				failed = append(failed, err)
			}
		default:
			if entry.Status == "ended" && task.State == Active {
				ended = append(ended, task.Note)
			}
			t.mu.Lock()
			delete(t.creates, task.Note)
			t.mu.Unlock()
		}
	}

	t.mu.Lock()
	for path, problem := range problems {
		if t.problems[path] != problem {
			slog.Warn("scheduled task cannot run", "note", path, "problem", problem)
		}
	}
	for path, task := range seen {
		if was, known := t.seen[path]; known && task.State == Paused && was.State != Paused {
			slog.Info("task.paused", "note", path)
		}
	}
	touched := !reflect.DeepEqual(t.problems, problems) || !reflect.DeepEqual(t.seen, seen)
	t.paths, t.problems, t.seen = paths, problems, seen
	if complete {
		kept := maps.Clone(t.results)
		maps.DeleteFunc(kept, func(path string, _ Result) bool { _, there := seen[path]; return !there })
		if len(kept) != len(t.results) {
			failed = append(failed, t.saveResults(kept))
		}
	}
	t.mu.Unlock()
	for _, path := range ended {
		if _, _, err := t.folder.Save(ctx, memory.Note{Path: path, State: Done}, memory.Source{By: "kami"}); err != nil {
			failed = append(failed, fmt.Errorf("say in %s that it is done: %w", path, err))
		}
	}
	if touched {
		t.schedules.Touch()
	}
	return errors.Join(failed...)
}
