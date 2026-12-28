package host

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/clock"
	"kami/harness/failure"
	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/internal/activity"
	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/internal/proactive"
)

// lessonKind names the approval for something that Kami wants to do differently from now on.
const lessonKind = "memory.lesson"

const (
	lessonsPath = memoryPath + "/lessons"

	// More than this at once would be work for the owner.
	lessonsWaiting = 3
	lessonEvidence = 6
	lessonText     = 4_000
	lessonWhy      = 600
	lessonAround   = 800 // characters of what was said before and after a quote
	judgeTimeout   = 2 * time.Minute
)

//go:embed lesson_judge_prompt.md
var lessonJudgePrompt string

// errNotLearned is why a suggestion was turned down before the owner saw it. The model reads it.
var errNotLearned = errors.New("not suggested")

// lessons are what Kami suggests to learn. A model decides what to suggest. That the owner
// really said what it rests on is checked here, a second model looks for a better reading, and
// only the owner's button saves it. What is saved is an ordinary note.
type lessons struct {
	store  *proactive.LessonStore
	folder *memory.Folder
	desk   *approvals.Service
	// chat reads what was said, without what the owner had Kami forget.
	chat func(ctx context.Context, id string) ([]sessionformat.Event, error)
	name func(chat string) string
	// topic gives what a topic is called, and an error if there is none.
	topic func(slug string) (string, error)
	// ask is one call of the model that checks answers.
	ask func(ctx context.Context, instructions, text string) (string, error)
	// published tells the owner's apps to read again what Kami did.
	published func()

	proposing sync.Mutex // one suggestion at a time
	mu        sync.Mutex // one change of the notes at a time
}

func (l *lessons) register() {
	l.desk.RegisterPrivate(lessonKind, l.apply)
	l.desk.RegisterEdit(lessonKind, l.edit)
	l.desk.NotByTyping(lessonKind)
}

// lessonPayload is what a card saves. The rest is in the store, once.
type lessonPayload struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// lessonView is what the card of the owner's apps shows.
type lessonView struct {
	Kind  string        `json:"kind"`
	Text  string        `json:"text"`
	Old   string        `json:"old,omitempty"`
	Topic string        `json:"topic,omitempty"` // empty if it holds everywhere
	Said  []lessonQuote `json:"said"`
}

type lessonQuote struct {
	Text string `json:"text"`
	Chat string `json:"chat"`
	At   int64  `json:"at"`
}

func (l *lessons) view(r approvals.Request) *lessonView {
	if l == nil || r.Kind != lessonKind {
		return nil
	}
	var payload lessonPayload
	if json.Unmarshal(r.Payload, &payload) != nil {
		return nil
	}
	lesson, err := l.store.Get(payload.ID)
	if err != nil {
		return nil
	}
	view := &lessonView{Kind: lesson.Kind, Text: payload.Text, Old: lesson.Old, Topic: lessonTopic(lesson)}
	if name, err := l.topic(view.Topic); view.Topic != "" && err == nil {
		view.Topic = name
	}
	for _, quote := range lesson.Evidence {
		view.Said = append(view.Said, lessonQuote{Text: quote.Text, Chat: l.name(quote.SessionID), At: quote.At})
	}
	return view
}

func lessonTopic(lesson proactive.Lesson) string {
	where := strings.TrimPrefix(lesson.Path+lesson.Place, "private/")
	if rest, ok := strings.CutPrefix(where, "topics/"); ok {
		slug, _, _ := strings.Cut(rest, "/")
		return slug
	}
	return ""
}

type lessonInput struct {
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Place    string `json:"place"`
	Path     string `json:"path"`
	Old      string `json:"old"`
	Text     string `json:"text"`
	Why      string `json:"why"`
	Outright bool   `json:"said_outright"`
	Evidence []struct {
		Chat    string  `json:"session_id"`
		Message *uint64 `json:"message_id"`
		Quote   string  `json:"quote"`
	} `json:"evidence"`
}

func decodeLesson(raw json.RawMessage) (in lessonInput, err error) {
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&in); err != nil {
		return in, err
	}
	for _, text := range []*string{&in.Title, &in.Place, &in.Path, &in.Old, &in.Text, &in.Why} {
		*text = strings.TrimSpace(*text)
	}
	in.Place = strings.Trim(in.Place, "/")
	switch {
	case in.Title == "" || len([]rune(in.Title)) > 80 || strings.ContainsAny(in.Title, "\r\n"):
		return in, errors.New("title is one line of at most 80 characters")
	case in.Why == "" || len([]rune(in.Why)) > lessonWhy:
		return in, fmt.Errorf("why says in at most %d characters what will be better", lessonWhy)
	case len([]rune(in.Text)) > lessonText:
		return in, fmt.Errorf("text has at most %d characters", lessonText)
	case len(in.Evidence) == 0 || len(in.Evidence) > lessonEvidence:
		return in, fmt.Errorf("give one to %d messages of the user as evidence", lessonEvidence)
	}
	switch in.Kind {
	case proactive.LessonRule, proactive.LessonHow:
		in.Path, in.Old = "", "" // Models fill them in, and they mean nothing here.
		if in.Text == "" || in.Place == "" {
			return in, errors.New("a rule or how-to needs text, and place: me or topics/<slug>")
		}
	case proactive.LessonChange:
		in.Place = ""
		if in.Path == "" || in.Old == "" || in.Old == in.Text {
			return in, errors.New("a change needs path, old, and other words in text")
		}
	default:
		return in, errors.New("kind is rule, how or change")
	}
	return in, nil
}

// propose shows the owner a card, or says why this is no lesson.
func (l *lessons) propose(ctx context.Context, chat string, in lessonInput) error {
	l.proposing.Lock()
	defer l.proposing.Unlock()
	known, err := l.store.List()
	if err != nil {
		return err
	}
	waiting := 0
	for _, old := range known {
		if old.State == proactive.LessonWaiting {
			waiting++
		}
		if old.State != proactive.LessonFailed && sameWords(old.Text, in.Text) && sameWords(old.Old, in.Old) {
			return fmt.Errorf("%w: the user has seen this one already, and it is %s", errNotLearned, old.State)
		}
	}
	if waiting >= lessonsWaiting {
		return fmt.Errorf("%w: %d suggestions still wait for the user. Suggest nothing more until they have answered", errNotLearned, waiting)
	}
	lesson := proactive.Lesson{ID: uuid.NewString(), Kind: in.Kind, Title: in.Title, Place: in.Place, Path: in.Path, Old: in.Old, Text: in.Text, Why: in.Why, State: proactive.LessonWaiting, At: clock.Now().UnixMilli()}
	if err := l.fits(&lesson); err != nil {
		return err
	}
	around, err := l.evidence(ctx, &lesson, in)
	if err != nil {
		return err
	}
	if err := l.doubt(ctx, lesson, around); err != nil {
		return err
	}
	payload, err := json.Marshal(lessonPayload{ID: lesson.ID, Text: lesson.Text})
	if err != nil {
		return err
	}
	if err := l.store.Add(ctx, lesson); err != nil {
		return err
	}
	_, err = l.desk.Create(approvals.Draft{Kind: lessonKind, Origin: approvals.Origin{Chat: chat, Task: lessonTask(lesson.ID)},
		Card: approvals.Card{Title: lesson.Title, Reason: lesson.Why, Detail: lessonDetail(lesson), Payload: payload}})
	if err != nil {
		return errors.Join(err, l.store.Update(lesson.ID, func(row *proactive.Lesson) { row.State = proactive.LessonFailed }))
	}
	slog.Info("lesson.suggested", "lesson", lesson.ID, "kind", lesson.Kind)
	return nil
}

// lessonTask names a lesson as the origin of its request, so that it can be taken back.
func lessonTask(id string) string { return "lesson:" + id }

func sameWords(a, b string) bool {
	return strings.EqualFold(strings.Join(strings.Fields(a), " "), strings.Join(strings.Fields(b), " "))
}

// fits checks that there is a place for the lesson. Only notes that guide Kami can be changed:
// a fact about the owner's life is no way of working.
func (l *lessons) fits(lesson *proactive.Lesson) error {
	if lesson.Kind != proactive.LessonChange {
		slug, inTopic := strings.CutPrefix(lesson.Place, "topics/")
		if lesson.Place == "me" {
			return nil
		}
		if inTopic && !strings.Contains(slug, "/") {
			if _, err := l.topic(slug); err == nil {
				return nil
			}
		}
		return errors.New("place is me, or topics/<slug> of a topic that exists")
	}
	path, err := l.folder.Path(lesson.Path)
	if err != nil {
		return err
	}
	note, err := l.folder.Read(path)
	if err != nil {
		return err
	}
	if !l.guides(note) {
		return errors.New("only rules and ways of working can be changed this way. Correct a fact with memory")
	}
	if strings.Count(note.Text(), lesson.Old) != 1 {
		return errors.New("old has to stand in the note exactly once, word for word. Read the note again")
	}
	lesson.Path = path
	return nil
}

func (l *lessons) guides(note memory.Note) bool {
	if note.Type == "Preference" || strings.HasSuffix(note.Path, "/preferences.md") {
		return true
	}
	known, err := l.store.List()
	return err == nil && slices.ContainsFunc(known, func(k proactive.Lesson) bool { return k.State == proactive.LessonKept && k.Path == note.Path })
}

// evidence checks that the owner wrote each quote, and gives what was said around them.
func (l *lessons) evidence(ctx context.Context, lesson *proactive.Lesson, in lessonInput) (string, error) {
	type place struct {
		chat string
		seq  uint64
	}
	seen, chats := map[place]bool{}, map[string][]sessionformat.Event{}
	var around strings.Builder
	for _, given := range in.Evidence {
		words := strings.Join(strings.Fields(given.Quote), " ")
		if words == "" || given.Message == nil {
			return "", errors.New("each evidence has session_id, message_id and the user's words in quote")
		}
		at := place{given.Chat, *given.Message}
		if seen[at] {
			continue // One message is one piece of evidence.
		}
		events, read := chats[at.chat]
		if !read {
			var err error
			if events, err = l.chat(ctx, at.chat); err != nil {
				return "", fmt.Errorf("chat %s cannot be read: %w", at.chat, err)
			}
			chats[at.chat] = events
		}
		index := slices.IndexFunc(events, func(e sessionformat.Event) bool { return e.Seq == at.seq })
		if index < 0 {
			return "", fmt.Errorf("%w: chat %s has no message %d", errNotLearned, at.chat, at.seq)
		}
		said, own := wordsOfOwner(events[index])
		if !own || !strings.Contains(strings.Join(strings.Fields(said.text), " "), words) {
			return "", fmt.Errorf("%w: message %d is not the user's, or does not say %q. Quote only the user's own words, exactly", errNotLearned, at.seq, cut(words, 80))
		}
		seen[at] = true
		lesson.Evidence = append(lesson.Evidence, proactive.Quote{SessionID: at.chat, Seq: at.seq, Text: words, At: said.at})
		before, after := neighbours(events, index)
		fmt.Fprintf(&around, "<said on=%q>\n<before>%s</before>\n<user quoted=%q>%s</user>\n<after>%s</after>\n</said>\n",
			time.UnixMilli(said.at).UTC().Format(time.DateOnly), before, words, cut(said.text, 2*lessonAround), after)
	}
	if len(seen) < 2 && !in.Outright && lesson.Kind != proactive.LessonChange {
		return "", fmt.Errorf("%w: one message can be a one-off. Wait until it happens again, or set said_outright if the user said in so many words that it should last", errNotLearned)
	}
	return around.String(), nil
}

// neighbours are the last thing that was said before a message, and the first one after it.
func neighbours(events []sessionformat.Event, index int) (before, after string) {
	text := func(event sessionformat.Event) string {
		if words, ok := wordsOfOwner(event); ok {
			return "User: " + cut(words.text, lessonAround)
		}
		if event.Type == "assistant/message" {
			if said := visibleText(event); said != "" {
				return "Assistant: " + cut(said, lessonAround)
			}
		}
		return ""
	}
	for i := index - 1; i >= 0 && before == ""; i-- {
		before = text(events[i])
	}
	replies := 0
	for i := index + 1; i < len(events) && replies < 2; i++ {
		if said := text(events[i]); said != "" {
			after, replies = strings.TrimSpace(after+"\n"+said), replies+1
		}
	}
	return before, after
}

// doubt has a second model look for a better reading. If it cannot be asked, the owner still
// decides: they see the same words of theirs on the card.
func (l *lessons) doubt(ctx context.Context, lesson proactive.Lesson, around string) error {
	ctx, cancel := context.WithTimeout(ctx, judgeTimeout)
	defer cancel()
	var text strings.Builder
	where := "everywhere"
	if topic := lessonTopic(lesson); topic != "" {
		where = "in the topic " + topic
	}
	fmt.Fprintf(&text, "<change kind=%q holds=%q>\n", lesson.Kind, where)
	if lesson.Old != "" {
		fmt.Fprintf(&text, "Until now: %s\nFrom now on: ", lesson.Old)
	}
	if lesson.Text == "" {
		text.WriteString("(taken out)")
	}
	fmt.Fprintf(&text, "%s\n</change>\n<reason>%s</reason>\n\n%s", lesson.Text, lesson.Why, around)
	answer, err := l.ask(ctx, lessonJudgePrompt, text.String())
	var verdict struct {
		Holds *bool  `json:"holds"`
		Doubt string `json:"doubt"`
	}
	if err == nil {
		from, to := strings.Index(answer, "{"), strings.LastIndex(answer, "}")
		if from < 0 || to < from || json.Unmarshal([]byte(answer[from:to+1]), &verdict) != nil || verdict.Holds == nil {
			err = errors.New("the answer was no verdict")
		}
	}
	if err != nil {
		if ctx.Err() != nil && context.Cause(ctx) == context.Canceled {
			return ctx.Err()
		}
		slog.Warn("lesson.unchecked", "lesson", lesson.ID, "error", err)
		failure.Report(ctx, err, "checking something that Kami wants to learn")
		return nil
	}
	if !*verdict.Holds {
		slog.Info("lesson.doubted", "lesson", lesson.ID)
		return fmt.Errorf("%w: a second look has doubts. %s", errNotLearned, cut(strings.TrimSpace(verdict.Doubt), 600))
	}
	return nil
}

// lessonOutcome tells the chat of the card what came of it. The note has the text.
func lessonOutcome(r approvals.Request) string {
	switch {
	case r.AnsweredBy == approvals.ByWithdrawal:
		return "The suggestion \"" + r.Title + "\" was taken back."
	case r.State == approvals.Refused:
		return "The user does not want you to learn \"" + r.Title + "\". Do not suggest it again, and go on as before."
	case r.State == approvals.Done:
		return "The user saved what you suggested to learn: \"" + r.Title + "\". " + r.Outcome
	}
	return "The user wanted to save \"" + r.Title + "\", but it could not be saved. Nothing was changed."
}

func lessonDetail(lesson proactive.Lesson) string {
	var out strings.Builder
	if lesson.Old != "" {
		out.WriteString("Until now:\n" + lesson.Old + "\n\nFrom now on:\n")
	}
	if lesson.Text == "" {
		out.WriteString("(taken out)")
	}
	out.WriteString(lesson.Text + "\n\nBecause you wrote:")
	for _, quote := range lesson.Evidence {
		out.WriteString("\n“" + quote.Text + "”")
	}
	return out.String()
}

// edit puts the owner's words into a card.
func (l *lessons) edit(r approvals.Request, text cards.DraftText) (approvals.Card, error) {
	var payload lessonPayload
	if json.Unmarshal(r.Payload, &payload) != nil {
		return approvals.Card{}, approvals.ErrInvalid
	}
	lesson, err := l.store.Get(payload.ID)
	if err != nil {
		return approvals.Card{}, fmt.Errorf("%w: the suggestion is gone", approvals.ErrInvalid)
	}
	words := strings.TrimSpace(strings.ReplaceAll(text.Body, "\r\n", "\n"))
	if words == "" && lesson.Kind != proactive.LessonChange || len([]rune(words)) > lessonText {
		return approvals.Card{}, fmt.Errorf("%w: a lesson has 1 to %d characters", approvals.ErrInvalid, lessonText)
	}
	payload.Text, lesson.Text = words, words
	card := r.Card
	card.Detail = lessonDetail(lesson)
	card.Payload, err = json.Marshal(payload)
	return card, err
}

// apply saves what the owner allowed as a note.
func (l *lessons) apply(ctx context.Context, r approvals.Request) (string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var payload lessonPayload
	if err := json.Unmarshal(r.Payload, &payload); err != nil {
		return "", fmt.Errorf("%w: %w", approvals.ErrNotMade, err)
	}
	lesson, err := l.store.Get(payload.ID)
	if err != nil {
		return "", fmt.Errorf("%w: the suggestion is gone", approvals.ErrNotMade)
	}
	lesson.Text, lesson.Request = payload.Text, r.ID
	source := memory.Source{By: "kami"}
	if len(lesson.Evidence) > 0 {
		first := lesson.Evidence[0]
		source.Resource, source.Title = fmt.Sprintf("kami-session:%s#%d", first.SessionID, first.Seq), l.name(first.SessionID)
	}
	lesson.Added = lesson.Text
	switch lesson.Kind {
	case proactive.LessonChange:
		err = l.folder.Replace(ctx, source, lesson.Path, lesson.Old, lesson.Text)
	case proactive.LessonRule:
		lesson.Added = "## " + lesson.Title + "\n\n" + lesson.Text
		lesson.Path, _, err = l.folder.Save(ctx, memory.Note{Type: "Preference", Place: lesson.Place, Body: lesson.Added}, source)
	default:
		lesson.Path, _, err = l.folder.Save(ctx, memory.Note{Type: "Note", Place: lesson.Place, Title: lesson.Title, Body: lesson.Text}, source)
	}
	if err != nil {
		return "", errors.Join(fmt.Errorf("%w: the note could not be changed: %w", approvals.ErrNotMade, err),
			l.store.Update(lesson.ID, func(row *proactive.Lesson) {
				row.State, row.EndedAt = proactive.LessonFailed, clock.Now().UnixMilli()
			}))
	}
	slog.Info("lesson.kept", "lesson", lesson.ID, "path", lesson.Path)
	if err := l.store.Update(lesson.ID, func(row *proactive.Lesson) {
		lesson.State, lesson.EndedAt = proactive.LessonKept, clock.Now().UnixMilli()
		*row = lesson
	}); err != nil {
		// The note is saved. Only its undo is lost, and the Memory page can still change it.
		slog.Error("remember a lesson", "lesson", lesson.ID, "error", err)
		failure.Report(ctx, err, "remembering a lesson")
	}
	return "It is in " + lesson.Path + " and holds from now on.", nil
}

// answered records a refusal, so that the same is not suggested again. The approvals call it
// once for every outcome, and again after a failure.
func (l *lessons) answered(r approvals.Request) error {
	if r.State != approvals.Refused {
		return nil // apply has done it.
	}
	id := strings.TrimPrefix(r.Task, "lesson:")
	err := l.store.Update(id, func(row *proactive.Lesson) {
		if row.State == proactive.LessonWaiting {
			row.State, row.EndedAt, row.Request = proactive.LessonRefused, clock.Now().UnixMilli(), r.ID
		}
	})
	if errors.Is(err, fs.ErrNotExist) {
		return nil // It was forgotten.
	}
	slog.Info("lesson.refused", "lesson", id)
	return err
}

// undo takes back what a lesson changed, wherever the note is by now. The error is
// memory.ErrChanged if its words were changed since.
func (l *lessons) undo(ctx context.Context, id string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	lesson, err := l.store.Get(id)
	if err != nil {
		return err
	}
	if lesson.State != proactive.LessonKept {
		return memory.ErrChanged
	}
	source := memory.Source{By: "owner"}
	if lesson.Kind == proactive.LessonChange && lesson.Added == "" {
		// The place of what was taken out is not known any more, so it goes to the end.
		_, _, err = l.folder.Save(ctx, memory.Note{Path: lesson.Path, Add: lesson.Old}, source)
	} else {
		notes, readErr := l.folder.Notes()
		at := slices.IndexFunc(notes, func(n memory.Note) bool { return strings.Count(n.Text(), lesson.Added) == 1 && n.Path == lesson.Path })
		if at < 0 { // The daily tidying can have moved it.
			at = slices.IndexFunc(notes, func(n memory.Note) bool { return strings.Count(n.Text(), lesson.Added) == 1 })
		}
		switch {
		case at < 0 && readErr != nil:
			return readErr
		case at < 0:
			return memory.ErrChanged
		case lesson.Kind == proactive.LessonHow && strings.TrimSpace(notes[at].Text()) == lesson.Added:
			err = l.folder.Delete(ctx, notes[at].Path, notes[at].Revision)
		default:
			err = l.folder.Replace(ctx, source, notes[at].Path, lesson.Added, lesson.Old)
		}
	}
	if err != nil {
		return err
	}
	slog.Info("lesson.undone", "lesson", id)
	err = l.store.Update(id, func(row *proactive.Lesson) {
		row.State, row.EndedAt = proactive.LessonUndone, clock.Now().UnixMilli()
	})
	l.published()
	return err
}

// forgotten takes back the cards of suggestions that hold what the owner had Kami forget.
func (l *lessons) forgotten(waiting []string) error {
	var problems []error
	for _, id := range waiting {
		problems = append(problems, l.desk.Withdraw(approvals.Origin{Task: lessonTask(id)}, "What it was about was forgotten."))
	}
	return errors.Join(problems...)
}

// routes add the undo to those of the memory.
func (l *lessons) routes(next http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/", next)
	mux.HandleFunc("DELETE "+lessonsPath+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		switch err := l.undo(r.Context(), r.PathValue("id")); {
		case err == nil:
			w.WriteHeader(http.StatusNoContent)
		case errors.Is(err, fs.ErrNotExist):
			settingsError(w, http.StatusNotFound, "lesson_not_found")
		case errors.Is(err, memory.ErrChanged):
			settingsError(w, http.StatusConflict, "memory_changed")
		default:
			slog.Error("undo a lesson", "error", err)
			settingsError(w, http.StatusServiceUnavailable, "memory_unavailable")
		}
	})
	return mux
}

const proposeLessonName = "propose_lesson"

// proposeLesson is the tool of the nightly look back, and of the owner's chats.
type proposeLesson struct {
	lessons *lessons
	chat    func() string // where the card goes
}

func (l *lessons) tools(chat string, selection agentpreset.Selection) []agent.Tool {
	if !selection.Allows(proposeLessonName, agentpreset.BuiltinToolSource(proposeLessonName)) {
		return nil
	}
	return []agent.Tool{proposeLesson{lessons: l, chat: func() string { return chat }}}
}

func (proposeLesson) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: proposeLessonName, Description: `Suggest one thing to do differently from now on, learned from what the user wrote. Load the skill self-reflection first. The user gets a card with your text and their words, and saves, edits or refuses it. Nothing holds before that. When the user tells you a rule outright in this chat, save it with memory instead. The quotes are compared with the chats, and a second model looks for a better reading: if it has doubts you are told, so narrow the suggestion or drop it.`,
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["kind","title","text","why","evidence"],"properties":{
			"kind":{"type":"string","enum":["rule","how","change"],"description":"rule: a preference. how: the steps of a job that comes again. change: other words for a part of a rule or way of working that is saved."},
			"title":{"type":"string","maxLength":80,"description":"A few words in the user's language that say what will be different"},
			"place":{"type":"string","description":"rule and how: me if it holds everywhere, or topics/<slug>"},
			"path":{"type":"string","description":"change: the note"},
			"old":{"type":"string","description":"change: the words that go, exactly as the note has them"},
			"text":{"type":"string","maxLength":4000,"description":"What to save, in Markdown. A rule ends with a line Why: and a line How to apply:. Empty takes old out."},
			"why":{"type":"string","maxLength":600,"description":"One or two sentences to the user: what happened, and what will be better"},
			"said_outright":{"type":"boolean","description":"The user said in so many words that it should last, so one message is enough"},
			"evidence":{"type":"array","minItems":1,"maxItems":6,"items":{"type":"object","additionalProperties":false,"required":["session_id","message_id","quote"],"properties":{"session_id":{"type":"string"},"message_id":{"type":"integer","description":"The number of the message in that chat, as session_search gives it"},"quote":{"type":"string","description":"The user's own words, exactly"}}}}}}`)}
}

func (proposeLesson) Validate(raw json.RawMessage) error { _, err := decodeLesson(raw); return err }

func (t proposeLesson) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	in, err := decodeLesson(raw)
	if err != nil {
		return "", err
	}
	if err := t.lessons.propose(ctx, t.chat(), in); err != nil {
		return "", err
	}
	return "The user sees it on a card, and decides. It does not hold yet.", nil
}

// mark names the lessons among the answered requests, so that they can be undone.
func (l *lessons) mark(entries []activity.Entry) {
	if l == nil {
		return
	}
	known, err := l.store.List()
	if err != nil {
		slog.Warn("read what Kami learned", "error", err)
		return
	}
	for _, lesson := range known {
		for i := range entries {
			if lesson.Request != "" && entries[i].ID == activity.Approval+":"+lesson.Request {
				lessonIn(&entries[i], lesson)
			}
		}
	}
}

// describe says what a lesson was. Its request keeps no text.
func (l *lessons) describe(e *activity.Entry) {
	if l == nil {
		return
	}
	known, err := l.store.List()
	if err != nil {
		slog.Warn("read what Kami learned", "error", err)
		return
	}
	at := slices.IndexFunc(known, func(k proactive.Lesson) bool {
		return k.Request != "" && e.ID == activity.Approval+":"+k.Request
	})
	if at < 0 {
		return
	}
	lesson := known[at]
	e.Text, e.Detail = lesson.Why, lessonDetail(lesson)
	lessonIn(e, lesson)
}

func lessonIn(e *activity.Entry, lesson proactive.Lesson) {
	if lesson.State == proactive.LessonKept || lesson.State == proactive.LessonUndone {
		e.Lesson, e.Undone = lesson.ID, lesson.State == proactive.LessonUndone
	}
}
