package host

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/harness/skills"
	"kami/internal/activity"
	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/internal/proactive"
)

// lessonDesk is a Host in which the owner has twice corrected the same thing.
type lessonDesk struct {
	*checkDesk
	learned *lessons
	chat    string
	first   uint64 // the messages
	second  uint64
	verdict string
	judged  []string
}

const (
	saidFirst  = "Way too long. Three sentences are enough for the plumber."
	saidSecond = "Again too long, please keep mails to tradespeople at three sentences."
)

func newLessonDesk(t *testing.T) *lessonDesk {
	t.Helper()
	d := &lessonDesk{checkDesk: newCheckDesk(t), verdict: `{"holds": true, "doubt": ""}`}
	off, end := context.WithCancel(context.Background())
	end()
	d.b.checker = &answerChecker{ctx: off, b: d.b} // It checks nothing.
	d.answer = func(string) []any { return backgroundText("Here is a shorter one.") }
	d.learned = &lessons{store: &proactive.LessonStore{Path: filepath.Join(d.root, "lessons.json")}, folder: d.folder, desk: d.desk.Service,
		chat: func(ctx context.Context, id string) ([]sessionformat.Event, error) {
			artifact, err := d.native.SessionArtifact(ctx, id)
			return artifact.Events, err
		},
		name:  func(string) string { return "Conversation" },
		topic: func(slug string) (string, error) { topic, err := d.topics.Get(slug); return topic.Title, err },
		ask: func(_ context.Context, _, text string) (string, error) {
			d.judged = append(d.judged, text)
			if d.verdict == "" {
				return "", errors.New("the model is away")
			}
			return d.verdict, nil
		},
		published: func() {},
	}
	d.desk.lessons = d.learned
	d.learned.register()
	d.chat = d.open(t)
	d.say(t, d.chat, saidFirst)
	eventually(t, "the first answer", func() bool { return len(d.turns(t, d.chat)) == 1 })
	d.say(t, d.chat, saidSecond)
	eventually(t, "the second answer", func() bool { return len(d.turns(t, d.chat)) == 2 })
	events, err := d.learned.chat(t.Context(), d.chat)
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range events {
		if words, ok := wordsOfOwner(event); ok {
			if d.first == 0 {
				d.first = words.seq
			} else {
				d.second = words.seq
			}
		}
	}
	return d
}

func (d *lessonDesk) quote(seq uint64, words string) map[string]any {
	return map[string]any{"session_id": d.chat, "message_id": seq, "quote": words}
}

func (d *lessonDesk) rule() map[string]any {
	return map[string]any{"kind": "rule", "title": "Short mails to tradespeople", "place": "me", "why": "You shortened two of them.",
		"text":     "Mails to tradespeople have at most three sentences.\nWhy: they are read on the phone.\nHow to apply: only to tradespeople.",
		"evidence": []any{d.quote(d.first, "Three sentences are enough"), d.quote(d.second, "keep mails to tradespeople at three  sentences")}}
}

func (d *lessonDesk) propose(input map[string]any) error {
	raw, _ := json.Marshal(input)
	tool := proposeLesson{lessons: d.learned, chat: func() string { return d.chat }}
	if err := tool.Validate(raw); err != nil {
		return err
	}
	_, err := tool.Execute(context.Background(), raw)
	return err
}

func with(input map[string]any, changes map[string]any) map[string]any {
	for name, value := range changes {
		if value == nil {
			delete(input, name)
		} else {
			input[name] = value
		}
	}
	return input
}

func (d *lessonDesk) settled(t *testing.T, id, state string) approvals.Request {
	t.Helper()
	var r approvals.Request
	eventually(t, "the request is "+state, func() bool {
		var err error
		if r, err = d.desk.Get(id); err != nil {
			t.Fatal(err)
		}
		return r.State == state
	})
	return r
}

func (d *lessonDesk) lesson(t *testing.T, state string) proactive.Lesson {
	t.Helper()
	var last proactive.Lesson
	eventually(t, "the lesson is "+state, func() bool {
		rows, err := d.learned.store.List()
		if err != nil {
			t.Fatal(err)
		}
		last = rows[len(rows)-1]
		return last.State == state
	})
	return last
}

func (d *lessonDesk) undo(id string) int {
	w := httptest.NewRecorder()
	d.learned.routes(http.NotFoundHandler()).ServeHTTP(w, httptest.NewRequest(http.MethodDelete, lessonsPath+"/"+id, nil))
	return w.Code
}

// Kami can get wrong what the owner said, who said it and how often. None of that reaches them.
func TestALessonNeedsTheOwnersOwnWords(t *testing.T) {
	d := newLessonDesk(t)
	events, err := d.learned.chat(t.Context(), d.chat)
	if err != nil {
		t.Fatal(err)
	}
	var answer uint64
	for _, event := range events {
		if event.Type == "assistant/message" {
			answer = event.Seq
		}
	}
	for name, c := range map[string]struct {
		change map[string]any
		want   string
	}{
		"invented words":      {map[string]any{"evidence": []any{d.quote(d.first, "Never write long mails"), d.quote(d.second, "Again too long")}}, "does not say"},
		"Kami's own words":    {map[string]any{"evidence": []any{d.quote(d.first, "Way too long"), d.quote(answer, "Here is a shorter one")}}, "not the user's"},
		"one message twice":   {map[string]any{"evidence": []any{d.quote(d.first, "Way too long"), d.quote(d.first, "Three sentences")}}, "one-off"},
		"no such message":     {map[string]any{"evidence": []any{d.quote(99_999, "Way too long")}}, "no message"},
		"no such chat":        {map[string]any{"evidence": []any{map[string]any{"session_id": "../x", "message_id": 1, "quote": "x"}}}, "cannot be read"},
		"a topic made up":     {map[string]any{"place": "topics/plumbing"}, "topics/<slug>"},
		"another place":       {map[string]any{"place": "people"}, "topics/<slug>"},
		"a change of nothing": {map[string]any{"kind": "change", "place": nil, "path": "me/preferences.md", "old": "x"}, ""},
	} {
		if err := d.propose(with(d.rule(), c.change)); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	d.verdict = `{"holds": false, "doubt": "They spoke of tradespeople, not of everyone."}`
	if err := d.propose(d.rule()); err == nil || !strings.Contains(err.Error(), "not of everyone") {
		t.Fatalf("a doubted lesson: %v", err)
	}
	if asked := d.judged[0]; !strings.Contains(asked, saidFirst) || !strings.Contains(asked, "Assistant: Here is a shorter one.") || !strings.Contains(asked, "User: "+saidSecond) {
		t.Fatalf("the second look got %s", asked)
	}
	d.waiting(t, 0)
	if rows, err := d.learned.store.List(); err != nil || len(rows) != 0 {
		t.Fatalf("%+v %v", rows, err)
	}
}

func TestTheOwnerEditsALessonAndUndoesIt(t *testing.T) {
	d := newLessonDesk(t)
	d.verdict = "" // The owner can still decide.
	if err := d.propose(d.rule()); err != nil {
		t.Fatal(err)
	}
	r := d.waiting(t, 1)
	if notes, _ := d.folder.Notes(); strings.Contains(notesText(notes), "tradespeople") {
		t.Fatal("it holds before the owner has saved it")
	}
	if notices, _ := d.desk.pages.NoticesAfter(0); len(notices) != 0 {
		t.Fatalf("the phone rang: %+v", notices)
	}
	changes, err := d.desk.waitingChanges()
	if err != nil || len(changes) != 1 || changes[0].Lesson == nil {
		t.Fatalf("%+v %v", changes, err)
	}
	if view := changes[0].Lesson; view.Kind != "rule" || len(view.Said) != 2 || view.Said[0].Text != "Three sentences are enough" || view.Said[0].At == 0 || !strings.Contains(view.Text, "at most three") {
		t.Fatalf("%+v", view)
	}
	if err := d.propose(d.rule()); err == nil || !strings.Contains(err.Error(), "seen this one") {
		t.Fatalf("the same again: %v", err)
	}
	turns := len(d.turns(t, d.chat))
	if _, err := d.desk.AnswerEdited(r.ID, r.Hash, cards.DraftText{Body: "Mails to tradespeople have at most four sentences."}); err != nil {
		t.Fatal(err)
	}
	lesson := d.lesson(t, proactive.LessonKept)
	note, err := d.folder.Read(lesson.Path)
	if err != nil || note.Type != "Preference" || !strings.Contains(note.Text(), "at most four sentences") || strings.Contains(note.Text(), "at most three") {
		t.Fatalf("%+v %v", note, err)
	}
	d.settled(t, r.ID, approvals.Done)

	did := &activityLog{approvals: d.desk.Service, lessons: d.learned}
	rows, err := did.answered(t.Context(), activity.Newest, 10)
	if err != nil || len(rows) != 1 || rows[0].Lesson != lesson.ID || rows[0].Undone {
		t.Fatalf("what Kami did: %+v %v", rows, err)
	}
	one, err := did.answeredOne(t.Context(), rows[0].ID)
	if err != nil || !strings.Contains(one.Detail, "at most four") || !strings.Contains(one.Detail, "Three sentences are enough") {
		t.Fatalf("%+v %v", one, err)
	}

	// The daily tidying can move it, and what else is in the note stays.
	if _, _, err := d.folder.Save(t.Context(), memory.Note{Type: "Preference", Place: "me", Body: "## Units\n\nUse metric units."}, memory.Source{By: "owner"}); err != nil {
		t.Fatal(err)
	}
	if code := d.undo(lesson.ID); code != http.StatusNoContent {
		t.Fatal(code)
	}
	notes, _ := d.folder.Notes()
	if text := notesText(notes); strings.Contains(text, "tradespeople") || !strings.Contains(text, "metric") {
		t.Fatalf("%s", text)
	}
	if code := d.undo(lesson.ID); code != http.StatusConflict {
		t.Fatalf("a second time: %d", code)
	}
	if code := d.undo("nothing"); code != http.StatusNotFound {
		t.Fatal(code)
	}
	if rows, _ := did.answered(t.Context(), activity.Newest, 10); !rows[0].Undone {
		t.Fatalf("%+v", rows)
	}
	if err := d.propose(with(d.rule(), map[string]any{"text": "Mails to  tradespeople have at most four sentences."})); err == nil || !strings.Contains(err.Error(), "undone") {
		t.Fatalf("suggested again after the undo: %v", err)
	}
	if now := len(d.turns(t, d.chat)); now != turns {
		t.Fatalf("%d turns were started for it", now-turns)
	}
}

func notesText(notes []memory.Note) string {
	var out strings.Builder
	for _, note := range notes {
		out.WriteString(note.Text() + "\n")
	}
	return out.String()
}

func TestARefusedLessonIsNotSuggestedAgain(t *testing.T) {
	d := newLessonDesk(t)
	if err := d.propose(d.rule()); err != nil {
		t.Fatal(err)
	}
	r := d.waiting(t, 1)
	if err := d.desk.SetTypedYes(true); err != nil {
		t.Fatal(err)
	}
	if _, answered, err := d.desk.AnswerTyped(d.chat, "yes", time.Now().Add(time.Hour)); err != nil || answered {
		t.Fatalf("a typed yes saved it: %v %v", answered, err)
	}
	if _, err := d.desk.Answer(r.ID, r.Hash, false); err != nil {
		t.Fatal(err)
	}
	d.lesson(t, proactive.LessonRefused)
	if err := d.propose(d.rule()); err == nil || !strings.Contains(err.Error(), "refused") {
		t.Fatalf("%v", err)
	}
	// Three at once are enough.
	for _, text := range []string{"One.", "Two.", "Three."} {
		if err := d.propose(with(d.rule(), map[string]any{"text": text})); err != nil {
			t.Fatal(err)
		}
	}
	if err := d.propose(with(d.rule(), map[string]any{"text": "Four."})); err == nil || !strings.Contains(err.Error(), "still wait") {
		t.Fatalf("%v", err)
	}
	// What the owner had Kami forget goes from the cards too.
	phrases, err := memory.NewPhrases([]string{"Three sentences are enough"})
	if err != nil {
		t.Fatal(err)
	}
	cuts, err := d.learned.store.PreviewForget(phrases)
	if err != nil || len(cuts) != 4 {
		t.Fatalf("%+v %v", cuts, err)
	}
	_, waiting, err := d.learned.store.ForgetApproved(phrases, cuts)
	if err := errors.Join(err, d.learned.forgotten(waiting)); err != nil {
		t.Fatal(err)
	}
	d.waiting(t, 0)
}

func TestALessonChangesARuleAndPutsItBack(t *testing.T) {
	d := newLessonDesk(t)
	owner := memory.Source{By: "owner"}
	path, _, err := d.folder.Save(t.Context(), memory.Note{Type: "Preference", Place: "me", Body: "## Mails\n\nKeep all mails very short.\n\n## Units\n\nUse metric units."}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := d.folder.Save(t.Context(), memory.Note{Path: "people/anna.md", Type: "Person", Title: "Anna", Body: "Rows on Tuesdays."}, owner); err != nil {
		t.Fatal(err)
	}
	change := func(path, old, text string) map[string]any {
		return with(d.rule(), map[string]any{"kind": "change", "place": nil, "path": path, "old": old, "text": text, "evidence": []any{d.quote(d.second, "mails to tradespeople")}})
	}
	if err := d.propose(change("people/anna.md", "Rows on Tuesdays.", "Rows on Fridays.")); err == nil || !strings.Contains(err.Error(), "only rules") {
		t.Fatalf("a fact: %v", err)
	}
	if err := d.propose(change(path, "Keep all mails long.", "x")); err == nil || !strings.Contains(err.Error(), "exactly once") {
		t.Fatalf("words that are not there: %v", err)
	}
	before, _ := d.folder.Read(path)
	for _, text := range []string{"Keep mails to tradespeople very short.", ""} {
		if err := d.propose(change(path, "Keep all mails very short.", text)); err != nil {
			t.Fatal(err)
		}
		r := d.waiting(t, 1)
		if _, err := d.desk.Answer(r.ID, r.Hash, true); err != nil {
			t.Fatal(err)
		}
		lesson := d.lesson(t, proactive.LessonKept)
		note, err := d.folder.Read(path)
		if err != nil || strings.Contains(note.Text(), "all mails") || !strings.Contains(note.Text(), text) || !strings.Contains(note.Text(), "metric") {
			t.Fatalf("%q: %s %v", text, note.Text(), err)
		}
		if code := d.undo(lesson.ID); code != http.StatusNoContent {
			t.Fatalf("%q: %d", text, code)
		}
		note, err = d.folder.Read(path)
		if err != nil || !strings.Contains(note.Text(), "Keep all mails very short.") || text != "" && note.Text() != before.Text() {
			t.Fatalf("%q: %s %v", text, note.Text(), err)
		}
	}

	// A way of working is a note of its own. Once the owner has changed it, it is theirs.
	how := with(d.rule(), map[string]any{"kind": "how", "title": "Weekly report", "place": "topics/work", "path": "topics/work/x.md", "old": "", "text": "1. Read the numbers.\n2. Write three lines."})
	if err := d.propose(how); err != nil {
		t.Fatal(err)
	}
	r := d.waiting(t, 1)
	if _, err := d.desk.Answer(r.ID, r.Hash, true); err != nil {
		t.Fatal(err)
	}
	lesson := d.lesson(t, proactive.LessonKept)
	note, err := d.folder.Read(lesson.Path)
	if err != nil || !strings.HasPrefix(lesson.Path, "topics/work/") || !d.learned.guides(note) {
		t.Fatalf("%+v %v", note, err)
	}
	if err := d.folder.Replace(t.Context(), owner, lesson.Path, "three lines", "five lines"); err != nil {
		t.Fatal(err)
	}
	if code := d.undo(lesson.ID); code != http.StatusConflict {
		t.Fatalf("it was changed since: %d", code)
	}
	if err := d.folder.Replace(t.Context(), owner, lesson.Path, "five lines", "three lines"); err != nil {
		t.Fatal(err)
	}
	if code := d.undo(lesson.ID); code != http.StatusNoContent {
		t.Fatal(code)
	}
	if _, err := d.folder.Read(lesson.Path); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the note is still there: %v", err)
	}
}

// The nightly run gets what was said, can only suggest, and rests when there is nothing new.
func TestKamiLooksBackOnceANight(t *testing.T) {
	d := newLessonDesk(t)
	d.on(t)
	if _, _, err := d.folder.Save(t.Context(), memory.Note{Type: "Preference", Place: "me", Body: "## Units\n\nUse metric units."}, memory.Source{By: "owner"}); err != nil {
		t.Fatal(err)
	}
	if err := seedReflection(filepath.Join(d.root, ".dsh")); err != nil {
		t.Fatal(err)
	}
	look := &reflection{ctx: d.ctx, b: d.b, lessons: d.learned, skills: &skills.Registry{DSHHome: filepath.Join(d.root, ".dsh")}}
	d.look = func(r checkRequest) []any {
		switch r.number {
		case 1:
			return backgroundCall("memory", map[string]any{"action": "save", "path": "me/preferences.md", "body": "I decide."})
		case 2:
			return backgroundCall(proposeLessonName, d.rule())
		}
		return backgroundText("ok")
	}
	look.start()
	look.wait()
	requests := d.requests()
	if len(requests) != 3 {
		t.Fatalf("%d requests", len(requests))
	}
	input := requests[0].input
	for _, want := range []string{"[", saidFirst, saidSecond, "Kami: Here is a shorter one.", "Use metric units.", "Try to prove yourself wrong", d.chat} {
		if !strings.Contains(input, want) {
			t.Errorf("it was not given %q", want)
		}
	}
	if strings.Contains(input, "name: self-reflection") {
		t.Error("the head of the skill is no instruction")
	}
	for _, name := range requests[0].tools {
		if name != "memory" && name != "session_search" && name != proposeLessonName {
			t.Errorf("it has %s", name)
		}
	}
	if notes, _ := d.folder.Notes(); strings.Contains(notesText(notes), "I decide.") {
		t.Errorf("it changed a note: %s", requests[1].last)
	}
	if r := d.waiting(t, 1); !d.native.IsMainSession(r.Chat) {
		t.Fatalf("the card is in %s", r.Chat)
	}

	// Not twice in a night, and not without anything new.
	look.start()
	look.wait()
	if err := d.learned.store.Looked(time.Now().Add(-reflectionPause - time.Hour)); err != nil {
		t.Fatal(err)
	}
	quiet := &reflection{ctx: d.ctx, b: d.b, lessons: d.learned, skills: look.skills}
	if said, err := quiet.said(t.Context(), time.Now().Add(time.Minute)); err != nil || said != "" {
		t.Fatalf("%q %v", said, err)
	}
	if got := len(d.requests()); got != 3 {
		t.Fatalf("it looked again: %d", got)
	}
	// The next night it learns what became of the first one.
	look.start()
	look.wait()
	if last := d.requests()[3].input; !strings.Contains(last, "waiting since") || !strings.Contains(last, "Short mails to tradespeople") {
		t.Fatalf("%s", last)
	}
}
