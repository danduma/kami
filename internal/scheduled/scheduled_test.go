package scheduled

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/topics"
)

const (
	mondays  = "DTSTART;TZID=Europe/London:20990105T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO"
	tomorrow = "DTSTART:20990105T090000Z\nRRULE:FREQ=DAILY;COUNT=1"
	mainID   = "11111111-1111-4111-8111-111111111111"
	sideID   = "22222222-2222-4222-8222-222222222222"
)

type chats struct{}

func (chats) EnsureTopicChat(context.Context, string, string, string) error { return nil }

// fixture has the real notes and the real schedule file. Restart opens both again.
type fixture struct {
	*Tasks
	t         *testing.T
	service   *topics.Service
	schedules *schedule.Service
	store     schedule.FileStore
	root      string
	gone      map[string]bool // chats
	delivered []string        // chat and text
	fails     bool
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{t: t, root: t.TempDir(), gone: map[string]bool{}, fails: true}
	f.store = schedule.FileStore{Path: filepath.Join(f.root, "schedule.json")}
	f.prepare()
	if err := f.service.Prepare(t.Context()); err != nil {
		t.Fatal(err)
	}
	f.start()
	t.Cleanup(func() { f.schedules.Close() })
	return f
}

// prepare opens everything without starting the schedules.
func (f *fixture) prepare() {
	f.t.Helper()
	var err error
	f.schedules, err = schedule.NewHostService(f.store, func(context.Context, string) error { return nil },
		func(_ context.Context, chat, text string) (string, error) {
			if f.fails {
				return "", errors.New("nothing is due in this test")
			}
			f.delivered = append(f.delivered, chat+" "+text)
			return "message", nil
		})
	if err != nil {
		f.t.Fatal(err)
	}
	f.schedules.SetSessionCreator(func(context.Context, string) error { return nil })
	f.schedules.SetSessionTargetCheck(func(_ context.Context, id string) error {
		if f.gone[id] {
			return os.ErrNotExist
		}
		return nil
	})
	folder := memory.NewFolder(filepath.Join(f.root, "memory"))
	f.service = topics.New(folder, filepath.Join(f.root, "topics.json"), chats{})
	if f.Tasks, err = New(folder, f.service, f.schedules, f.root); err != nil {
		f.t.Fatal(err)
	}
	f.Main = func() string { return mainID }
}

func (f *fixture) start() {
	f.t.Helper()
	if err := f.schedules.Start(f.t.Context()); err != nil {
		f.t.Fatal(err)
	}
	if err := f.Sync(f.t.Context()); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) restart() {
	f.t.Helper()
	f.schedules.Close()
	f.prepare()
	f.start()
}

func (f *fixture) entry(task Task) schedule.Entry {
	f.t.Helper()
	entry, err := f.schedules.ViewTask(task.ID)
	if err != nil {
		f.t.Fatal(err)
	}
	return entry
}

func (f *fixture) get(note string) Task {
	f.t.Helper()
	task, err := f.find(note, "")
	if err != nil {
		f.t.Fatal(err)
	}
	return task
}

func (f *fixture) file(note string) string {
	return filepath.Join(f.folder.Root(), filepath.FromSlash(note))
}

// rewrite changes the note as an editor does.
func (f *fixture) rewrite(note, old, now string) {
	f.t.Helper()
	data, err := os.ReadFile(f.file(note))
	if err != nil || !strings.Contains(string(data), old) {
		f.t.Fatalf("%q is not in %s (%v)", old, data, err)
	}
	if err := os.WriteFile(f.file(note), []byte(strings.Replace(string(data), old, now, 1)), 0o600); err != nil {
		f.t.Fatal(err)
	}
	if err := f.Sync(f.t.Context()); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) set(change Change) Task {
	f.t.Helper()
	task, err := f.Set(f.t.Context(), change)
	if err != nil || task.Problem != "" {
		f.t.Fatalf("%+v %v", task, err)
	}
	return task
}

func (f *fixture) posts() Task {
	f.t.Helper()
	return f.set(Change{Title: "Draft posts", Topic: "work", Times: mondays, Instructions: "Draft three posts.\n\nAsk before publishing."})
}

func TestDraftThreePostsEveryMonday(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	topic, _ := f.service.Get("work")
	entry := f.entry(task)
	if task.Note != "topics/work/scheduled/draft-posts.md" || task.State != Active || task.NextRun == "" || entry.Status != "active" || entry.SessionID != topic.SessionID ||
		entry.Topic != "work" || entry.Note != task.Note || entry.Record.Prompt != "Draft three posts.\n\nAsk before publishing." {
		t.Fatalf("%+v %+v", task, entry)
	}
	note, err := f.folder.Read(task.Note)
	if err != nil || note.Type != "Scheduled task" || note.State != "active" || note.Key("x-when") != "schedule" || note.Key("x-schedule") != entry.Record.RRule || note.Key("x-chat") != "" {
		t.Fatalf("%s %v", note.Bytes(), err)
	}
	// Saying it again changes that task and makes no second one.
	again := f.set(Change{Title: "Draft posts", Topic: "work", Instructions: "Draft four posts."})
	if again.Note != task.Note || f.entry(again).Record.Prompt != "Draft four posts." || again.Times != task.Times {
		t.Fatalf("%+v", again)
	}
	if rows, _ := f.List(true); len(rows) != 1 {
		t.Fatal(rows)
	}
	if _, err := f.Set(t.Context(), Change{Task: "draft-posts", Times: "every Monday"}); !errors.Is(err, schedule.ErrInvalid) {
		t.Fatal("times that cannot be read were saved", err)
	}
	if _, err := f.Set(t.Context(), Change{Task: "nothing", Title: "X"}); !errors.Is(err, schedule.ErrNotFound) {
		t.Fatal(err)
	}
}

// Two reminders with one name at different times are two reminders.
func TestPillsInTheMorningAndInTheEvening(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	morning := f.set(Change{Title: "Pills", Times: "DTSTART:20990105T080000Z\nRRULE:FREQ=DAILY", Instructions: "Take the pills."})
	evening := f.set(Change{Title: "Pills", Times: "DTSTART:20990105T200000Z\nRRULE:FREQ=DAILY", Instructions: "Take the pills."})
	if morning.Note != "me/scheduled/pills.md" || evening.Note != "me/scheduled/pills-2.md" || morning.ID == evening.ID {
		t.Fatalf("%+v %+v", morning, evening)
	}
	if _, err := f.Pause(t.Context(), "Pills", true); !errors.Is(err, schedule.ErrInvalid) || !strings.Contains(err.Error(), evening.Note) {
		t.Fatal("one of two was picked, or they were not named", err)
	}
}

// Every place that a task can run in, and what its note says about it.
func TestWhereATaskRuns(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	work, _ := f.service.Get("work")
	travel, _ := f.service.Get("travel")
	const topicSide = "33333333-3333-4333-8333-333333333333"
	if err := f.service.MoveChat(t.Context(), topicSide, "travel"); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]struct{ topic, chat, folder, xChat, session string }{
		"main by default": {"", "", "me/scheduled", "", mainID},
		"main by its id":  {"", mainID, "me/scheduled", "", mainID},
		"topic":           {"work", "", "topics/work/scheduled", "", work.SessionID},
		"topic by chat":   {"", work.SessionID, "topics/work/scheduled", "", work.SessionID},
		"side chat":       {"", sideID, "me/scheduled", sideID, sideID},
		"chat in a topic": {"", topicSide, "topics/travel/scheduled", topicSide, topicSide},
		"new once":        {"", schedule.NewOnce, "me/scheduled", schedule.NewOnce, ""},
		"new each":        {"travel", schedule.NewEach, "topics/travel/scheduled", schedule.NewEach, ""},
	} {
		task := f.set(Change{Title: name, Topic: want.topic, Chat: want.chat, Times: mondays, Instructions: "Go."})
		note, _ := f.folder.Read(task.Note)
		if filepath.Dir(task.Note) != want.folder || note.Key("x-chat") != want.xChat || f.entry(task).SessionID != want.session {
			t.Errorf("%s: %+v, x-chat %q, runs in %q", name, task, note.Key("x-chat"), f.entry(task).SessionID)
		}
	}
	// It moves with its identity, and the note no longer names the old chat.
	side := f.get("side-chat")
	if err := f.Record(side.Note, Result{Outcome: "completed", Text: "Went."}); err != nil {
		t.Fatal(err)
	}
	moved := f.set(Change{Task: "side chat", Topic: "travel"})
	data, _ := os.ReadFile(f.file(moved.Note))
	if moved.ID != side.ID || moved.Note != "topics/travel/scheduled/side-chat.md" || moved.Last == nil || strings.Contains(string(data), "x-chat") || f.entry(moved).SessionID != travel.SessionID {
		t.Fatalf("%+v\n%s", moved, data)
	}
	if _, err := os.Stat(f.file(side.Note)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the old note is still there", err)
	}
	f.restart()
	if again := f.get(moved.Note); again.ID != side.ID {
		t.Fatal("it became another task after a restart", again)
	}
}

// A permission can hang on the id, so no other task may ever get it.
func TestATaskHasAnIdOfItsOwn(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	posts := f.posts()
	fares := f.set(Change{Title: "Fares", Topic: "travel", When: OnNews, Instructions: "Tell me when fares fall."})
	for _, task := range []Task{posts, fares} {
		moved := f.set(Change{Task: task.Note, Title: "Renamed " + task.Title, Topic: MainChat, Instructions: "Something else."})
		if moved.ID != task.ID || moved.Note == task.Note {
			t.Fatalf("%+v became %+v", task, moved)
		}
		if ids := f.IDs([]string{task.Note, moved.Note}); ids[0] != "" || ids[1] != task.ID {
			t.Fatal(ids)
		}
		if _, err := f.Remove(t.Context(), moved.Note, "", ""); err != nil {
			t.Fatal(err)
		}
	}
	if again := f.posts(); again.Note != posts.Note || again.ID == posts.ID {
		t.Fatalf("a new task has the id of the old one: %+v", again)
	}

	// A copy of the file, and a note that somebody wrote without an id.
	posts = f.get(posts.Note)
	data, err := os.ReadFile(f.file(posts.Note))
	if err != nil {
		t.Fatal(err)
	}
	copied, bare := "topics/work/scheduled/a-copy.md", "topics/work/scheduled/bare.md"
	for note, text := range map[string]string{copied: string(data), bare: strings.Replace(string(data), "x-id: "+posts.ID+"\n", "", 1)} {
		if err := os.WriteFile(f.file(note), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, note := range []string{posts.Note, copied, bare} {
		task := f.get(note)
		if !strings.Contains(string(mustRead(t, f.file(note))), "x-id: "+task.ID) || f.entry(task).Note != note {
			t.Fatalf("%+v", task)
		}
		ids[task.ID] = true
	}
	if len(ids) != 3 || !ids[posts.ID] || f.get(posts.Note).ID != posts.ID {
		t.Fatal("the copy took the id", ids)
	}

	// Somebody moves the file by hand.
	other := "topics/travel/scheduled/draft-posts.md"
	if err := os.MkdirAll(filepath.Dir(f.file(other)), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(f.file(posts.Note), f.file(other)); err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(t.Context()); err != nil || f.get(other).ID != posts.ID || f.entry(posts).Note != other {
		t.Fatalf("%+v %v", f.get(other), err)
	}
}

func mustRead(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestPausingHoldsAcrossARestart(t *testing.T) {
	t.Parallel()
	for name, pause := range map[string]func(*fixture, Task) error{
		"told": func(f *fixture, task Task) error { _, err := f.Pause(f.t.Context(), task.Slug, true); return err },
		"note": func(f *fixture, task Task) error {
			f.rewrite(task.Note, "x-state: active", "x-state: paused")
			return nil
		},
		"app": func(f *fixture, task Task) error {
			off := false
			_, err := f.Edit(f.t.Context(), Edit{ID: task.ID, Action: "update", Patch: &Patch{Active: &off}})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			task := f.posts()
			if err := pause(f, task); err != nil {
				t.Fatal(err)
			}
			for range 2 {
				now := f.get(task.Note)
				if now.State != Paused || now.NextRun != "" || f.entry(task).Status != "paused" {
					t.Fatalf("%+v", now)
				}
				f.restart()
			}
			if task, err := f.Pause(t.Context(), "Draft posts", false); err != nil || task.State != Active || f.entry(task).Status != "active" {
				t.Fatalf("%+v %v", task, err)
			}
		})
	}
}

func TestEditsWhileTheHostWasOff(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	f.rewrite(task.Note, "BYDAY=MO", "BYDAY=FR")
	f.restart()
	if entry := f.entry(task); !strings.Contains(entry.Record.RRule, "BYDAY=FR") {
		t.Fatal(entry.Record.RRule)
	}
	f.schedules.Close()
	if err := os.Remove(f.file(task.Note)); err != nil {
		t.Fatal(err)
	}
	f.prepare()
	f.start()
	if _, err := f.schedules.ViewTask(task.ID); !errors.Is(err, schedule.ErrNotFound) {
		t.Fatal("the schedule outlived its note", err)
	}
}

func TestAnEditIsNoticedWhenTheFolderIsRead(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); f.Run(ctx) }()
	defer func() { cancel(); <-done }()
	data, _ := os.ReadFile(f.file(task.Note))
	if err := os.WriteFile(f.file(task.Note), []byte(strings.Replace(string(data), "x-state: active", "x-state: paused", 1)), 0o600); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for f.entry(task).Status != "paused" {
		if time.Now().After(deadline) {
			t.Fatal("not noticed")
		}
		if _, err := f.folder.Notes(); err != nil { // As recall does for every message.
			t.Fatal(err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestATaskThatCannotBeFollowedRestsAndSaysWhy(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	side := f.set(Change{Title: "Fares", Chat: sideID, Times: mondays, Instructions: "Check fares."})
	for _, edit := range [][2]string{{"x-when: schedule", "x-when: [schedule"}, {"FREQ=WEEKLY", "FREQ=SOMETIMES"}} {
		f.rewrite(task.Note, edit[0], edit[1])
		row, err := f.Row(task.ID)
		if err != nil || row.Problem == "" || row.Status != "paused" || f.entry(task).Status != "paused" || f.entry(side).Status != "active" {
			t.Fatalf("%s: %+v %v", edit[1], row, err)
		}
		f.rewrite(task.Note, edit[1], edit[0])
		if now := f.get(task.Note); now.Problem != "" || f.entry(task).Status != "active" {
			t.Fatalf("after it was put right: %+v", now)
		}
	}
	f.gone[sideID] = true
	if err := f.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	if now := f.get(side.Note); !strings.Contains(now.Problem, "chat is gone") || f.entry(side).Status != "paused" {
		t.Fatalf("%+v", now)
	}
}

func TestAnUnreadableFolderRemovesNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	closed := filepath.Dir(f.file(task.Note))
	if err := os.Chmod(closed, 0); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(closed, 0o700)
	_ = f.Sync(t.Context())
	if err := os.Chmod(closed, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(t.Context()); err != nil || f.entry(task).Status != "active" {
		t.Fatal("the task went with the folder", err)
	}
}

func TestAnArchivedTopicsTasksRest(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	for _, archived := range []bool{true, false} {
		if _, err := f.service.Archive(t.Context(), "work", archived); err != nil {
			t.Fatal(err)
		}
		if err := f.Sync(t.Context()); err != nil {
			t.Fatal(err)
		}
		row, err := f.Row(task.ID)
		if err != nil || row.Resting != archived || (row.Status == "active") == archived || (f.entry(task).Status == "active") == archived {
			t.Fatalf("archived %v: %+v %v", archived, row, err)
		}
	}
}

func TestTheAppChangesTheNote(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.posts()
	title, prompt, ask := "Weekly posts", "Draft two posts.", true
	row, err := f.Edit(t.Context(), Edit{ID: task.ID, Action: "update", Patch: &Patch{Title: &title, Prompt: &prompt, AskFirst: &ask,
		Timing: &schedule.Timing{Kind: "weekly", Weekly: &schedule.LocalTimeInput{Time: "08:15:00", TimeZone: "Europe/London", Weekdays: []int{2}}}}})
	if err != nil || row.Record.Title != title || row.Record.Prompt != prompt || row.Record.Kind != "weekly" || !row.AskFirst || !f.AskFirst([]string{task.Note}) {
		t.Fatalf("%+v %v", row, err)
	}
	note, err := f.folder.Read(task.Note)
	if err != nil || note.Title != title || note.Text() != prompt || !strings.Contains(note.Key("x-schedule"), "T081500\nRRULE:FREQ=WEEKLY;BYDAY=TU") {
		t.Fatalf("%s %v", note.Bytes(), err)
	}
	if _, err := f.Edit(t.Context(), Edit{ID: task.ID, Action: "delete", ExpectedUpdatedAt: json.RawMessage(`"2020-01-01T00:00:00.000Z"`)}); !errors.Is(err, schedule.ErrConflict) {
		t.Fatal("a change of an old view went through", err)
	}
	if _, err := f.Edit(t.Context(), Edit{ID: task.ID, Action: "delete"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(f.file(task.Note)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the note is still there", err)
	}
	if _, err := f.schedules.ViewTask(task.ID); !errors.Is(err, schedule.ErrNotFound) {
		t.Fatal(err)
	}
	seconds := int64(7200)
	made, err := f.Make(t.Context(), Create{Title: "Look", Prompt: "Look at it.", Timing: &schedule.Timing{Kind: "every", EverySeconds: &seconds},
		Target: &schedule.Target{Kind: "new", Create: &schedule.TargetCreate{CWD: "/work"}}})
	if err != nil || made.Record.Kind != "every" || made.Record.EverySeconds != seconds || made.Target.Create == nil || made.Target.Create.CWD != "/work" {
		t.Fatalf("%+v %v", made, err)
	}
	f.restart()
	if row, err := f.Row(made.Record.ID); err != nil || row.Target.Create == nil {
		t.Fatalf("the folder for its new chats is forgotten: %+v %v", row, err)
	}
}

func TestATaskOnNewsHasNoTimeAndKeepsItsResult(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	task := f.set(Change{Title: "Fares", Topic: "travel", When: OnNews, Instructions: "Tell me when fares fall."})
	if err := f.Record(task.Note, Result{At: "2027-01-04T09:01:00Z", Outcome: "completed", Text: "They fell."}); err != nil {
		t.Fatal(err)
	}
	f.restart()
	news, err := f.News()
	if err != nil || len(news) != 1 || news[0].Last == nil || news[0].Last.Text != "They fell." {
		t.Fatalf("%+v %v", news, err)
	}
	row, err := f.Row(task.ID)
	if err != nil || row.Record.Kind != "news" || row.Status != "active" || row.Record.ScheduledAt != "" || row.Topic != "travel" || row.Last == nil {
		t.Fatalf("%+v %v", row, err)
	}
	if _, err := f.Pause(t.Context(), task.Note, true); err != nil {
		t.Fatal(err)
	}
	if news, _ := f.News(); len(news) != 0 {
		t.Fatal(news)
	}
	// It can get times, and lose them again.
	if now := f.set(Change{Task: task.Note, Times: mondays, State: Active}); now.When != OnSchedule || now.NextRun == "" {
		t.Fatalf("%+v", now)
	}
	if now := f.set(Change{Task: task.Note, When: OnNews}); now.NextRun != "" {
		t.Fatalf("%+v", now)
	}
	if _, err := f.Remove(t.Context(), "Fares", "", ""); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(filepath.Join(f.root, resultsFile)); strings.Contains(string(data), "fell") {
		t.Fatal("the result outlived the task")
	}
}

func TestAReminderIsDoneAfterItsTime(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.fails = false
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); f.Run(ctx) }()
	defer func() { cancel(); <-done }()
	soon := time.Now().UTC().Add(2 * time.Second)
	task := f.set(Change{Title: "Call Anna", Times: "DTSTART:" + soon.Format("20060102T150405") + "Z\nRRULE:FREQ=DAILY;COUNT=1", Instructions: "Call Anna."})
	deadline := time.Now().Add(10 * time.Second)
	for f.get(task.Note).State != Done {
		if time.Now().After(deadline) {
			t.Fatalf("%+v", f.get(task.Note))
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(f.delivered) != 1 || !strings.HasPrefix(f.delivered[0], mainID) {
		t.Fatal(f.delivered)
	}
	row, err := f.Row(task.ID)
	if err != nil || row.Status != "ended" || row.LastDelivery == nil || row.Record.Kind != "at" {
		t.Fatalf("%+v %v", row, err)
	}
	if _, err := f.Pause(t.Context(), task.Note, false); !errors.Is(err, schedule.ErrInvalid) {
		t.Fatal("a time that is over was set again", err)
	}
	// The same words again are a new reminder; a new time for this one wakes it.
	if second := f.set(Change{Title: "Call Anna", Times: tomorrow, Instructions: "Call Anna."}); second.Note == task.Note {
		t.Fatal(second)
	}
	if woken := f.set(Change{Task: task.Note, Times: tomorrow}); woken.State != Active || woken.ID != task.ID || woken.NextRun == "" {
		t.Fatalf("%+v", woken)
	}
	f.set(Change{Task: task.Note, State: Done})
	if count, err := f.ClearDone(t.Context()); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	if _, err := os.Stat(f.file(task.Note)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}

// The one chat that is made for a task stays its chat, whatever else changes.
func TestOneNewChatIsMadeOnce(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.fails = false
	task := f.set(Change{Title: "Diary", Chat: schedule.NewOnce, Times: mondays, Instructions: "Ask about the day."})
	if _, err := f.schedules.RunNow(t.Context(), task.ID); err != nil {
		t.Fatal(err)
	}
	first := f.entry(task).SessionID
	f.set(Change{Task: task.Note, Instructions: "Ask about the week."})
	f.restart()
	if now := f.entry(task); first == "" || now.SessionID != first || now.Record.Prompt != "Ask about the week." {
		t.Fatalf("%q, then %+v", first, now)
	}
}

func TestArchivingAChatRemovesItsTasks(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	side := f.set(Change{Title: "Side", Chat: sideID, Times: mondays, Instructions: "Go."})
	work := f.posts()
	if err := f.schedules.ArchiveSession(t.Context(), sideID, false, func() error { return nil }); !errors.Is(err, schedule.ErrSessionHasSchedule) {
		t.Fatal(err)
	}
	if err := f.schedules.ArchiveSession(t.Context(), sideID, true, func() error { f.gone[sideID] = true; return nil }); err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	if rows, err := f.List(true); err != nil || len(rows) != 1 || rows[0].Note != work.Note {
		t.Fatalf("%+v %v, and not %s", rows, err, side.Note)
	}
}

func TestEveryStarterCanBeTurnedOn(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	starters, err := topics.Starters()
	if err != nil || len(starters) == 0 {
		t.Fatal(starters, err)
	}
	for _, starter := range starters {
		topic, err := f.service.Create(t.Context(), starter.Title)
		if err != nil {
			t.Fatal(err)
		}
		for _, suggested := range starter.Tasks {
			change := Change{Topic: topic.Slug, Title: suggested.Title, When: suggested.When, Instructions: suggested.Instructions, AskFirst: &suggested.AskFirst}
			if suggested.When == OnSchedule {
				change.Times = "DTSTART;TZID=Asia/Tokyo:20270104T" + strings.ReplaceAll(suggested.At, ":", "") + "00\nRRULE:" + suggested.Repeat
			}
			task := f.set(change)
			if task.AskFirst != suggested.AskFirst || (task.NextRun != "") != (suggested.When == OnSchedule) {
				t.Errorf("%s, %s: %+v", starter.Title, suggested.Title, task)
			}
		}
	}
}

func TestTheChatsOfATaskHearOfAChangeMadeElsewhere(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	told := make(chan string, 9)
	f.schedules.Close()
	f.prepare()
	f.schedules.ConfigureDelivery(schedule.Limits{}, func(context.Context, schedule.Receipt, bool) (bool, error) { return false, nil },
		func(_ context.Context, chat, text string) error { told <- chat + " " + text; return nil })
	f.start()
	heard := func(chat, change string) {
		t.Helper()
		select {
		case text := <-told:
			if !strings.HasPrefix(text, chat) || !strings.Contains(text, "change: "+change) {
				t.Fatal(text)
			}
		case <-time.After(20 * time.Second):
			t.Fatal("nobody was told of", change)
		}
	}
	// Kami made it in the main chat for a side chat, and the owner changes it in an app.
	task := f.set(Change{Title: "Pack", Instructions: "Remind me to pack.", Times: tomorrow, Chat: sideID, From: mainID})
	heard(sideID, "created")
	f.set(Change{Task: task.Note, Title: "Pack the big bag", From: sideID})
	paused := false
	if _, err := f.Edit(t.Context(), Edit{ID: task.ID, Action: "update", Patch: &Patch{Active: &paused}}); err != nil {
		t.Fatal(err)
	}
	heard(sideID, "updated")
	// One that waits for news has no schedule, and its chat hears of it all the same.
	f.set(Change{Task: task.Note, When: OnNews, State: Active})
	heard(sideID, "updated")
	if _, err := f.Edit(t.Context(), Edit{ID: task.ID, Action: "delete"}); err != nil {
		t.Fatal(err)
	}
	heard(sideID, "deleted")
	if len(told) != 0 {
		t.Fatal(<-told)
	}
}
