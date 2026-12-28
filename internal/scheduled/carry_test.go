package scheduled

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"kami/harness/memory"
	"kami/harness/schedule"
)

const topicSide = "33333333-3333-4333-8333-333333333333"

// before leaves the files as the version with duties and plain tasks left them.
func (f *fixture) before() (document schedule.Document, dutyIDs map[string]string) {
	f.t.Helper()
	f.schedules.Close()
	now := time.Date(2098, 12, 1, 10, 7, 13, 0, time.UTC)
	work, _ := f.service.Get("work")
	if err := f.service.MoveChat(f.t.Context(), topicSide, "travel"); err != nil {
		f.t.Fatal(err)
	}
	record := func(record schedule.Record, err error) schedule.Record {
		f.t.Helper()
		if err != nil {
			f.t.Fatal(err)
		}
		return record
	}
	london := schedule.LocalTimeInput{Time: "09:00:00", TimeZone: "Europe/London"}
	weekly := london
	weekly.Weekdays = []int{1, 4}
	delivery := &schedule.Receipt{ScheduledAt: "2026-12-01T09:00:00.000Z", DeliveredAt: "2026-12-01T09:00:01.000Z", MessageID: "m1", TargetSessionID: mainID}
	history := schedule.History{Records: []schedule.Receipt{{ScheduledAt: "2026-12-01T09:00:00.000Z", DeliveredAt: "2026-12-01T09:00:01.000Z", MessageID: "m1", TargetSessionID: mainID, Prompt: "Before"}}}
	session := func(id string) *schedule.Target { return &schedule.Target{Kind: "session", SessionID: id} }
	add := func(target *schedule.Target, topic, status string, record schedule.Record) {
		task := schedule.Task{Record: record, Target: target, Topic: topic, Status: status, CreatedAt: "2026-11-01T09:00:00.000Z", UpdatedAt: "2026-12-01T09:00:01.000Z", DeliveryHistory: history}
		task.LastDelivery = delivery
		document.Tasks = append(document.Tasks, task)
	}
	document.Version = 1
	add(session(mainID), "", "active", record(schedule.NewAfter("after", "In an hour", "# Say\nhello", 3600, now)))
	add(session(mainID), "", "active", record(schedule.NewAt("at", "At a time", "Say hello", "2099-01-02T08:00:00Z", now)))
	add(session(sideID), "", "active", record(schedule.NewEvery("every", "Every two hours", "Look", 7200, now)))
	add(session(work.SessionID), "", "active", record(schedule.NewDaily("daily", "Daily", "Look", london, now)))
	add(session(topicSide), "", "paused", record(schedule.NewWeekly("weekly", "Weekly", "Look", weekly, now)))
	add(&schedule.Target{Kind: "new", Create: &schedule.TargetCreate{CWD: "/work"}}, "", "active", record(schedule.NewCron("cron", "Cron", "Look", schedule.CronInput{Expression: "30 6 1 * *", TimeZone: "Europe/London"}, now)))
	add(session(work.SessionID), "work", "active", record(schedule.NewRRule("rrule", "Daily", "Look", "DTSTART:20981215T090000Z\nRRULE:FREQ=MONTHLY", now)))
	over := record(schedule.NewAt("over", "Over", "Said", "2098-12-02T08:00:00Z", now))
	over.ScheduledAt = "2026-12-01T08:00:00.000Z"
	add(session(mainID), "", "ended", over)

	dutyIDs = map[string]string{}
	results := map[string]Result{}
	if _, err := f.service.Archive(f.t.Context(), "development", true); err != nil {
		f.t.Fatal(err)
	}
	for path, text := range map[string]string{
		"me/duties/morning.md":            "x-when: schedule\nx-schedule: |-\n  DTSTART;TZID=Europe/London:20990105T070000\n  RRULE:FREQ=DAILY\n",
		"topics/work/duties/posts.md":     "x-when: schedule\nx-ask-first: true\nx-schedule: |-\n  DTSTART;TZID=Europe/London:20990105T090000\n  RRULE:FREQ=WEEKLY;BYDAY=MO\n",
		"topics/travel/duties/fares.md":   "x-when: news\n",
		"topics/development/duties/ci.md": "x-when: schedule\nx-schedule: |-\n  DTSTART;TZID=Europe/London:20990105T090000\n  RRULE:FREQ=DAILY\n",
	} {
		file := f.file(path)
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			f.t.Fatal(err)
		}
		name := strings.TrimSuffix(filepath.Base(path), ".md")
		if err := os.WriteFile(file, []byte("---\ntype: Duty\ntitle: "+name+"\nx-state: active\n"+text+"x-mine: kept\n---\n\n# "+name+"\n\nDo "+name+".\n"), 0o600); err != nil {
			f.t.Fatal(err)
		}
		results[path] = Result{At: "2026-12-01T09:00:00Z", Outcome: "completed", Text: "Did " + name}
		note, err := f.folder.Read(path)
		if err != nil {
			f.t.Fatal(err)
		}
		if times := note.Key(keySchedule); times != "" {
			record := record(schedule.NewRRule("duty-"+name, name, "Do "+name+".", times, now))
			status := "active"
			if name == "ci" {
				status = "paused"
			}
			topic, target := "", session(mainID)
			if parts := strings.Split(path, "/"); parts[0] == "topics" {
				home, _ := f.service.Get(parts[1])
				topic, target = parts[1], session(home.SessionID)
			}
			add(target, topic, status, record)
			document.Tasks[len(document.Tasks)-1].Duty = path
			dutyIDs[path] = record.ID
		}
	}
	data, _ := json.Marshal(results)
	if err := os.WriteFile(filepath.Join(f.root, oldResults), data, 0o600); err != nil {
		f.t.Fatal(err)
	}
	if err := os.WriteFile(f.file("topics/work/links.md"), []byte("---\ntype: Note\ntitle: Links\n---\n\n# Links\n\nSee [posts](duties/posts.md).\n"), 0o600); err != nil {
		f.t.Fatal(err)
	}
	if err := f.store.Save(f.t.Context(), document); err != nil {
		f.t.Fatal(err)
	}
	document, err := f.store.Load(f.t.Context())
	if err != nil {
		f.t.Fatal(err)
	}
	return document, dutyIDs
}

// brokenStore stops the carry-over at a write of the schedule.
type brokenStore struct{ schedule.Store }

func (brokenStore) Save(context.Context, schedule.Document) error {
	return errors.New("the disk is full")
}

func (f *fixture) checkCarried(before schedule.Document) {
	f.t.Helper()
	catalog, err := f.schedules.Catalog()
	if err != nil || len(catalog) != len(before.Tasks) {
		f.t.Fatalf("%d tasks became %d (%v)", len(before.Tasks), len(catalog), err)
	}
	notes := map[string]bool{}
	for _, old := range before.Tasks {
		now, err := f.schedules.ViewTask(old.Record.ID)
		if err != nil {
			f.t.Fatal(old.Record.ID, err)
		}
		if notes[now.Note] || now.Note == "" {
			f.t.Errorf("%s has the note %q", old.Record.ID, now.Note)
		}
		notes[now.Note] = true
		if now.Record.ScheduledAt != old.Record.ScheduledAt || now.Status != old.Status || !reflect.DeepEqual(now.Target, old.Target) ||
			now.Record.Title != old.Record.Title || now.Record.Prompt != old.Record.Prompt || now.CreatedAt != old.CreatedAt || !reflect.DeepEqual(now.LastDelivery, old.LastDelivery) {
			f.t.Errorf("%s changed:\n%+v\n%+v", old.Record.ID, old, now)
		}
		page, err := f.schedules.History(old.Record.ID, 10, nil)
		if err != nil || len(page.Records) != 1 || page.Records[0].Prompt != "Before" {
			f.t.Errorf("%s lost its history: %+v %v", old.Record.ID, page, err)
		}
		// The next times after this one are the same too.
		at, _ := time.Parse(time.RFC3339Nano, old.Record.ScheduledAt)
		if old.Status == "active" && old.Record.Kind != "at" && old.Record.Kind != "after" {
			was, err1 := schedule.ResolveRecurringOccurrence(old.Record, at.Add(time.Second))
			is, err2 := schedule.ResolveRecurringOccurrence(now.Record, at.Add(time.Second))
			if was != is || err1 != nil || err2 != nil {
				f.t.Errorf("%s: after that %+v, was %+v (%v %v)", old.Record.ID, is, was, err1, err2)
			}
		}
	}
	tasks, err := f.List(true)
	if err != nil || len(tasks) != len(before.Tasks)+1 { // One duty follows the news.
		f.t.Fatalf("%d notes, %v", len(tasks), err)
	}
	for _, task := range tasks {
		note, err := f.folder.Read(task.Note)
		if err != nil || note.Type != memory.ScheduledTask || task.Problem != "" {
			f.t.Errorf("%+v: %s %v", task, note.Type, err)
		}
	}
}

func TestEverythingIsCarriedOver(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	before, _ := f.before()
	f.prepare()
	if err := os.WriteFile(f.file("AGENTS.md"), []byte("# Mine\n- A duty has `x-when`: `schedule`\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.CarryOver(t.Context(), f.store); err != nil {
		t.Fatal(err)
	}
	f.start()
	f.checkCarried(before)
	if err := f.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	for note, want := range map[string]string{
		"me/scheduled/in-an-hour.md": "", "me/scheduled/every-two-hours.md": sideID, "topics/work/scheduled/daily.md": "", "topics/work/scheduled/daily-2.md": "",
		"topics/travel/scheduled/weekly.md": topicSide, "me/scheduled/cron.md": schedule.NewEach, "me/scheduled/morning.md": "", "topics/development/scheduled/ci.md": "",
	} {
		if task := f.get(note); task.Chat != want {
			t.Errorf("%s runs in %q, want %q", note, task.Chat, want)
		}
	}
	if task := f.get("me/scheduled/over.md"); task.State != Done {
		t.Error(task)
	}
	posts := f.get("topics/work/duties/posts.md") // As an approval of before names it.
	if posts.Note != "topics/work/scheduled/posts.md" || posts.Last == nil || posts.Last.Text != "Did posts" || !f.AskFirst([]string{"topics/work/duties/posts.md"}) || f.Gone("topics/work/duties/posts.md") {
		t.Errorf("%+v", posts)
	}
	if note, _ := f.folder.Read(posts.Note); note.Key("x-mine") != "kept" {
		t.Error("the owner's own key is gone")
	}
	if data, _ := os.ReadFile(f.file("topics/work/links.md")); !strings.Contains(string(data), "(scheduled/posts.md)") {
		t.Errorf("a link does not follow:\n%s", data)
	}
	if data, _ := os.ReadFile(f.file("AGENTS.md")); string(data) != "# Mine\n- A scheduled task has `x-when`: `schedule`\n" {
		t.Errorf("%s", data)
	}
	for _, gone := range []string{"me/duties", "topics/work/duties"} {
		if _, err := os.Stat(f.file(gone)); !errors.Is(err, os.ErrNotExist) {
			t.Error(gone, "is still there")
		}
	}
	copied := schedule.FileStore{Path: filepath.Join(t.TempDir(), "schedule.json")}
	data, err := os.ReadFile(filepath.Join(f.root, scheduleCopy))
	if err == nil {
		err = os.WriteFile(copied.Path, data, 0o600)
	}
	if document, loadErr := copied.Load(t.Context()); err != nil || loadErr != nil || !reflect.DeepEqual(document, before) {
		t.Error("the copy is not what was there before", err, loadErr)
	}

	// Another start changes nothing.
	for range 2 {
		f.schedules.Close()
		f.prepare()
		if err := f.CarryOver(t.Context(), f.store); err != nil {
			t.Fatal(err)
		}
		f.start()
		f.checkCarried(before)
	}
}

// Whatever was written when the power went, the next start finishes it.
func TestAnInterruptedCarryOverGoesOn(t *testing.T) {
	t.Parallel()
	steps := map[string]func(f *fixture){
		"only the plan": func(f *fixture) {
			document, _ := f.store.Load(f.t.Context())
			notes, _ := f.folder.Notes()
			planned, err := f.plan(document, notes)
			if err == nil {
				err = f.save(movedFile, planned)
			}
			if err != nil {
				f.t.Fatal(err)
			}
		},
		"the notes but not the schedule": func(f *fixture) {
			if err := f.CarryOver(f.t.Context(), brokenStore{f.store}); err == nil {
				f.t.Fatal("a failed write was not told")
			}
		},
		"half of the notes": func(f *fixture) {
			_ = f.CarryOver(f.t.Context(), brokenStore{f.store})
			for _, note := range []string{"me/scheduled/cron.md", "topics/work/scheduled/daily-2.md"} {
				if err := os.Remove(f.file(note)); err != nil {
					f.t.Fatal(err)
				}
			}
			from, to := f.file("topics/work/scheduled/posts.md"), f.file("topics/work/duties/posts.md")
			if err := errors.Join(os.MkdirAll(filepath.Dir(to), 0o700), os.Rename(from, to)); err != nil {
				f.t.Fatal(err)
			}
		},
		"all but the results": func(f *fixture) {
			if err := f.CarryOver(f.t.Context(), f.store); err != nil {
				f.t.Fatal(err)
			}
			if err := os.Remove(filepath.Join(f.root, resultsFile)); err != nil {
				f.t.Fatal(err)
			}
		},
	}
	for name, stop := range steps {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			before, _ := f.before()
			f.prepare()
			stop(f)
			f.schedules.Close()
			f.prepare()
			if err := f.CarryOver(t.Context(), f.store); err != nil {
				t.Fatal(err)
			}
			f.start()
			f.checkCarried(before)
			if posts := f.get("topics/work/scheduled/posts.md"); posts.Last == nil {
				t.Error("its last result is gone")
			}
		})
	}
}

// A duty that cannot be moved must not run without what its note asks for.
func TestADutyThatCannotBeMovedRests(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	_, ids := f.before()
	const path = "topics/work/duties/posts.md"
	if err := os.Chmod(f.file(path), 0); err != nil {
		t.Fatal(err)
	}
	f.prepare()
	if err := f.CarryOver(t.Context(), f.store); err == nil {
		t.Fatal("nobody was told")
	}
	document, err := f.store.Load(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range document.Tasks {
		if task.Record.ID == ids[path] && (task.Duty != path || task.Note != "") {
			t.Fatalf("%+v", task)
		}
	}
	if err := os.Chmod(f.file(path), 0o600); err != nil {
		t.Fatal(err)
	}
	f.schedules.Close()
	f.prepare()
	if err := f.CarryOver(t.Context(), f.store); err != nil {
		t.Fatal(err)
	}
	f.start()
	if posts := f.get("topics/work/scheduled/posts.md"); posts.ID != ids[path] || posts.NextRun == "" {
		t.Fatalf("%+v", posts)
	}
}
