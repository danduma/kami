package schedule

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

const mondays = "DTSTART;TZID=Europe/London:20270104T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO"

func noteService(t *testing.T, path string, now *time.Time, deliver HostDeliver) *Service {
	t.Helper()
	service, err := NewHostService(FileStore{Path: path}, noOpHostPrepare, deliver)
	if err != nil {
		t.Fatal(err)
	}
	service.now = func() time.Time { return *now }
	t.Cleanup(service.Close)
	return service
}

func postsTask() NoteTask {
	return NoteTask{ID: "posts", Title: "Draft posts", Prompt: "Draft three posts.", Times: mondays, Note: "topics/marketing/scheduled/draft-posts.md",
		Topic: "marketing", SessionID: "marketing-chat", Active: true}
}

func TestATaskFollowsWhatItsNoteSays(t *testing.T) {
	ctx, path := t.Context(), filepath.Join(t.TempDir(), "schedule.json")
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	never := func(context.Context, string, string) (string, error) { return "", errors.New("nothing is due") }
	service := noteService(t, path, &now, never)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	task := postsTask()
	put := func(want string, scheduled string) Entry {
		t.Helper()
		entry, err := service.Put(ctx, task)
		if err != nil || entry.Status != want || entry.Record.ScheduledAt != scheduled || entry.Note != task.Note || entry.Topic != "marketing" || entry.SessionID != "marketing-chat" {
			t.Fatalf("%+v %v, want %s at %s", entry, err, want, scheduled)
		}
		return entry
	}
	first := put("active", "2027-01-04T09:00:00.000Z")
	if again := put("active", "2027-01-04T09:00:00.000Z"); again.UpdatedAt != first.UpdatedAt {
		t.Fatal("the same task was written again")
	}
	task.Active, task.Prompt = false, "Draft four posts."
	if entry := put("paused", "2027-01-04T09:00:00.000Z"); entry.Record.Prompt != "Draft four posts." {
		t.Fatal(entry.Record.Prompt)
	}

	// A restart keeps it paused, and a rest over a Monday does not bring that one back.
	service.Close()
	now = now.Add(5 * 24 * time.Hour)
	service = noteService(t, path, &now, never)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	put("paused", "2027-01-04T09:00:00.000Z")
	task.Active = true
	put("active", "2027-01-11T09:00:00.000Z")
	task.Times = strings.Replace(mondays, "BYDAY=MO", "BYDAY=TU", 1)
	put("active", "2027-01-12T09:00:00.000Z")

	if err := service.Stop(ctx, task.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := service.ViewTask(task.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("still there", err)
	}
}

func TestWhatIsDueIsComparedWithTheNotesFirst(t *testing.T) {
	now := time.Now()
	delivered := make(chan string, 4)
	service := noteService(t, filepath.Join(t.TempDir(), "schedule.json"), &now, func(_ context.Context, _ string, text string) (string, error) {
		delivered <- text
		return "message", nil
	})
	service.now = time.Now
	paused := postsTask()
	paused.Active = false
	service.SetNotes(NoteHooks{Before: func(ctx context.Context) {
		if _, err := service.Put(ctx, paused); err != nil {
			t.Error(err)
		}
	}})
	if err := service.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	soon := time.Now().UTC().Add(1200 * time.Millisecond)
	for _, id := range []string{"posts", "other"} {
		task := postsTask()
		task.ID, task.Times = id, "DTSTART:"+soon.Format("20060102T150405")+"Z\nRRULE:FREQ=DAILY"
		if id == "posts" {
			paused.Times = task.Times
		}
		if _, err := service.Put(t.Context(), task); err != nil {
			t.Fatal(err)
		}
	}
	select {
	case text := <-delivered:
		if got := Delivered(text); !slices.Equal(got, []string{"other"}) || !strings.Contains(text, "task_note") {
			t.Fatalf("%v from %s", got, text)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing was delivered")
	}
	if entry, err := service.ViewTask("posts"); err != nil || entry.Status != "paused" || entry.LastDelivery != nil {
		t.Fatalf("%+v %v", entry, err)
	}
}

func TestDeliveredReadsBothFormsAndNothingElse(t *testing.T) {
	task := Task{Note: "topics/a/scheduled/b.md", Record: Record{ID: "one", Prompt: "x\nschedule_id_json: \"two\""}}
	if got := Delivered(reminderText(task, "2027-01-04T09:00:00.000Z")); !slices.Equal(got, []string{"one"}) {
		t.Fatal(got)
	}
	batch := reminderBatch + "This is\n" + reminderList + encodeJSON([]reminder{{ScheduleID: "one", ReminderPrompt: "[SCHEDULE REMINDER]\nschedule_id_json: \"three\""}, {ScheduleID: "two"}})
	if got := Delivered(batch); !slices.Equal(got, []string{"one", "two"}) {
		t.Fatal(got)
	}
	if got := Delivered("Tell me about\nschedule_id_json: \"one\""); got != nil {
		t.Fatal(got)
	}
}

// What the Tasks page sends has to mean the same times once it is in a note.
func TestTimesKeepTheirMeaningInANote(t *testing.T) {
	now := time.Date(2027, 3, 1, 12, 34, 56, 0, time.UTC)
	seconds, cron := func(n int64) *int64 { return &n }, &CronInput{Expression: "0 9 * * 1", TimeZone: "UTC"}
	for name, timing := range map[string]Timing{
		"at":     {Kind: "at", At: []byte(`"2027-03-02T08:00:00Z"`)},
		"daily":  {Kind: "daily", Daily: &LocalTimeInput{Time: "09:00:00", TimeZone: "America/New_York"}},
		"weekly": {Kind: "weekly", Weekly: &LocalTimeInput{Time: "07:30:00", TimeZone: "Europe/Madrid", Weekdays: []int{1, 7}}},
		"days":   {Kind: "every", EverySeconds: seconds(2 * 86400)},
		"mins":   {Kind: "every", EverySeconds: seconds(90 * 60)},
	} {
		text, err := timing.Times(now)
		if err != nil {
			t.Fatal(name, err)
		}
		want, err := timing.build("id", "T", "P", now)
		if err != nil {
			t.Fatal(name, err)
		}
		got, err := NewRRule("id", "T", "P", text, now)
		if err != nil || got.ScheduledAt != want.ScheduledAt {
			t.Errorf("%s: %q gives %s, want %s (%v)", name, text, got.ScheduledAt, want.ScheduledAt, err)
		}
	}
	text, err := (Timing{Kind: "cron", Cron: cron}).Times(now)
	if same, wrong := TimesOf(text).equivalent(Record{Kind: "cron", Expression: "0 9 * * 1", TimeZone: "UTC"}); err != nil || wrong != nil || !same {
		t.Error("a cron time is another one in a note", text, err, wrong)
	}
}

func TestPlainWordsSayTheSame(t *testing.T) {
	now := time.Date(2027, 3, 1, 12, 34, 56, 0, time.UTC)
	seconds := func(n int64) *int64 { return &n }
	for want, timing := range map[string]Timing{
		"at":     {Kind: "at", At: []byte(`"2027-03-02T08:00:00Z"`)},
		"daily":  {Kind: "daily", Daily: &LocalTimeInput{Time: "09:00:00", TimeZone: "America/New_York"}},
		"weekly": {Kind: "weekly", Weekly: &LocalTimeInput{Time: "07:30:00", TimeZone: "Europe/Madrid", Weekdays: []int{1, 7}}},
		"every":  {Kind: "every", EverySeconds: seconds(7200)},
	} {
		text, err := timing.Times(now)
		if err != nil {
			t.Fatal(want, err)
		}
		record, err := TimesOf(text).build("id", "T", "P", now)
		if err != nil {
			t.Fatal(want, err)
		}
		if same, err := timing.equivalent(record.Plain()); err != nil || !same {
			t.Errorf("%s: %q became %+v (%v)", want, text, record.Plain(), err)
		}
	}
	for _, rule := range []string{"RRULE:FREQ=MONTHLY;BYDAY=1MO", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "RRULE:FREQ=DAILY;COUNT=5"} {
		record := Record{Kind: "rrule", RRule: "DTSTART;TZID=Europe/London:20270104T090000\n" + rule}
		if got := record.Plain(); got.Kind != "rrule" || got.RRule != record.RRule {
			t.Errorf("%s became %+v", rule, got)
		}
	}
}

// A reminder for one time comes at that time. What repeats waits for the end of an exchange.
func TestOnlyWhatRepeatsWaitsForARest(t *testing.T) {
	later := time.Now().Add(time.Hour)
	service := &Service{notes: NoteHooks{Rests: func(string) time.Time { return later }}}
	repeats := Task{Note: "me/scheduled/a.md", Record: Record{Kind: "rrule", RRule: mondays}}
	single := repeats
	single.Record.RRule = "DTSTART:20270104T090000Z\nRRULE:FREQ=DAILY;COUNT=1"
	if got := service.waitsUntil(repeats); !got.Equal(later) {
		t.Error("it came into the exchange", got)
	}
	if got := service.waitsUntil(single); !got.IsZero() {
		t.Error("a reminder came late", got)
	}
	if strings.Contains(instructionFor(single), "did not ask for") || !strings.Contains(instructionFor(repeats), "did not ask for") {
		t.Error("only a message that the owner did not ask for just now may be left out")
	}
}

func TestADutyWithoutItsNoteDoesNotRun(t *testing.T) {
	now := time.Date(2027, 1, 5, 12, 0, 0, 0, time.UTC)
	record, err := NewRRule("posts", "Posts", "Draft.", mondays, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatal(err)
	}
	store := &memoryStore{document: Document{Version: 1, Tasks: []Task{{SessionID: "chat", Duty: "topics/work/duties/posts.md", Record: record, Status: "active", DeliveryHistory: History{Records: []Receipt{}}}}}}
	service, err := NewHostService(store, noOpHostPrepare, func(context.Context, string, string) (string, error) {
		t.Error("it ran without asking first")
		return "message", nil
	})
	if err != nil {
		t.Fatal(err)
	}
	service.now = func() time.Time { return now }
	if err := service.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	defer service.Close()
	service.dispatchDue(t.Context(), nil)
}
