package scheduled

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"maps"
	"reflect"
	"slices"
	"strings"

	"github.com/google/uuid"
	"kami/harness/clock"
	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/topics"
)

// Change is a new task, or what changes in one. Empty fields stay as they are.
type Change struct {
	Task         string // an existing one, by its note, id, file name or title
	Title        string
	When         string
	Times        string // DTSTART and RRULE
	Instructions string
	State        string
	AskFirst     *bool
	// Chat is the chat it runs in, schedule.NewOnce or schedule.NewEach. Topic is a slug or
	// MainChat, and means the chat of that topic unless Chat is given too.
	Chat, Topic string
	Create      *schedule.TargetCreate // for new chats
	By          string                 // who writes the note
	// From is the chat in which the change is made. Its other chats are told of it.
	From string
}

func invalid(format string, args ...any) error {
	return errors.Join(schedule.ErrInvalid, fmt.Errorf(format, args...))
}

// find takes the note, the id, the file name or the title of a task. A name that several
// have means the one in this topic, if there is only one.
func (t *Tasks) find(name, topic string) (Task, error) {
	tasks, err := t.List(true)
	if err != nil {
		return Task{}, err
	}
	name = strings.TrimSpace(name)
	path := t.now(strings.TrimPrefix(strings.TrimPrefix(name, t.folder.Root()+"/"), "memory/"))
	for _, same := range []func(Task) bool{
		func(task Task) bool { return task.Note == path || task.ID == name },
		func(task Task) bool { return task.Slug == name },
		func(task Task) bool { return strings.EqualFold(task.Title, name) },
	} {
		found := slices.DeleteFunc(slices.Clone(tasks), func(task Task) bool { return !same(task) })
		for _, narrower := range []func(Task) bool{
			func(task Task) bool { return topic != "" && task.Topic != topic },
			func(task Task) bool { return task.State == Done },
		} {
			if some := slices.DeleteFunc(slices.Clone(found), narrower); len(found) > 1 && len(some) > 0 {
				found = some
			}
		}
		switch len(found) {
		case 0:
			continue
		case 1:
			return found[0], nil
		}
		var notes []string
		for _, task := range found {
			notes = append(notes, task.Note)
		}
		return Task{}, invalid("several scheduled tasks are called %q; give the note of one: %s", name, strings.Join(notes, ", "))
	}
	return Task{}, fmt.Errorf("%w: there is no scheduled task %q", schedule.ErrNotFound, name)
}

// existing is the task that a change without a name is for. Saying a thing again changes
// it and makes no second one. Two reminders of one name at other times are two.
func (t *Tasks) existing(change Change, topic string) (Task, bool, error) {
	tasks, err := t.List(true)
	if err != nil {
		return Task{}, false, err
	}
	for _, task := range tasks {
		if task.State != Done && task.Topic == topic && strings.EqualFold(task.Title, change.Title) &&
			(change.When == "" || change.When == task.When && (task.When == OnNews || change.Times == task.Times)) {
			return task, true, nil
		}
	}
	return Task{}, false, nil
}

// Set writes the note of a task and then makes its schedule.
func (t *Tasks) Set(ctx context.Context, change Change) (Task, error) {
	change.Title, change.Instructions, change.Task = strings.TrimSpace(change.Title), strings.TrimSpace(change.Instructions), strings.TrimSpace(change.Task)
	if change.Times != "" && change.When == "" {
		change.When = OnSchedule
	}
	var current Task
	var err error
	if change.Task != "" {
		if current, err = t.find(change.Task, change.Topic); err != nil {
			return Task{}, err
		}
	}
	home, chat, err := t.destination(change, current)
	if err != nil {
		return Task{}, err
	}
	if home.Archived {
		return Task{}, invalid("the topic %q is archived; its tasks rest until it is brought back", home.Title)
	}
	if change.Task == "" {
		same, found, err := t.existing(change, home.Slug)
		if err != nil {
			return Task{}, err
		}
		if found {
			current = same
		} else if change.Title == "" || change.Instructions == "" || change.When == "" {
			return Task{}, invalid("a new scheduled task needs a title, instructions, and either times or news")
		}
	}

	when, state := cmp.Or(change.When, current.When), cmp.Or(change.State, current.State, Active)
	switch when {
	case OnSchedule:
		times := cmp.Or(change.Times, current.Times)
		// One that goes on needs a time to come. One that rests may have none.
		if change.Times != "" || state == Active && (current.State != Active || current.When != OnSchedule) {
			if change.Times, err = schedule.CheckTimes(times, clock.Now()); err != nil {
				return Task{}, errors.Join(schedule.ErrInvalid, err)
			}
			if change.State == "" && current.State == Done {
				state = Active // A new time wakes what was over.
			}
		}
	case OnNews:
	default:
		return Task{}, invalid("a scheduled task runs on a schedule or on news")
	}

	note := memory.Note{Path: current.Note, Type: memory.ScheduledTask, Title: change.Title, State: state}
	if change.Instructions != "" {
		note.Body = bodyOf(cmp.Or(change.Title, current.Title), change.Instructions)
	}
	fields := map[string]any{keyWhen: when}
	if current.Note == "" {
		fields[keyID] = uuid.NewString()
	}
	if change.Times != "" {
		fields[keySchedule] = change.Times
	}
	if change.AskFirst != nil {
		fields[keyAskFirst] = *change.AskFirst
	}
	if chat != current.Chat {
		fields[keyChat] = chat
		if chat == "" {
			fields[keyChat] = memory.Nothing
		}
	}
	for _, key := range slices.Sorted(maps.Keys(fields)) {
		if err := note.Set(key, fields[key]); err != nil {
			return Task{}, err
		}
	}
	var heard []string
	if current.Note != "" {
		heard = t.chatsOf(current)
	}
	path, err := t.write(ctx, note, current, home.Slug, change)
	if err != nil {
		return Task{}, err
	}
	if err := t.Sync(ctx); err != nil {
		return Task{}, fmt.Errorf("the task is saved in %s, but its schedule is not up to date yet: %w", path, err)
	}
	task, err := t.find(path, "")
	if err == nil && !reflect.DeepEqual(task, current) {
		t.tell(append(heard, t.chatsOf(task)...), task, change.From, map[bool]string{true: "created", false: "updated"}[current.Note == ""])
	}
	return task, err
}

// chatsOf lists the chats that a task runs in or was made in.
func (t *Tasks) chatsOf(task Task) []string {
	var chats []string
	if catalog, err := t.schedules.Catalog(); err == nil {
		for _, entry := range catalog {
			if entry.Record.ID == task.ID {
				chats = entry.InvolvedSessionIDs
			}
		}
	}
	if task.Chat != "" && task.Chat != schedule.NewOnce && task.Chat != schedule.NewEach {
		chats = append(chats, task.Chat)
	} else if home, err := t.home(task.Topic); err == nil && task.Chat == "" {
		chats = append(chats, home.SessionID)
	}
	return chats
}

// tell lets the chats of a task know of a change that was made elsewhere, so that Kami does
// not go by the old one there.
func (t *Tasks) tell(chats []string, task Task, from, change string) {
	slices.Sort(chats)
	chats = slices.DeleteFunc(slices.Compact(chats), func(id string) bool { return id == "" || id == from })
	t.schedules.Tell(chats, schedule.Record{ID: task.ID, Title: task.Title}, change)
}

// destination is the topic whose folder the task belongs in after a change, and the chat
// that its note has to name.
func (t *Tasks) destination(change Change, current Task) (home topics.Topic, chat string, err error) {
	newChat := change.Chat == schedule.NewOnce || change.Chat == schedule.NewEach
	switch {
	case change.Topic != "":
		if home, err = t.home(change.Topic); err != nil {
			return home, "", invalid("there is no topic %q", change.Topic)
		}
		return home, chatIn(home, change.Chat), nil
	case change.Chat != "" && !newChat:
		return t.placeOf(change.Chat)
	case current.Note != "":
		home, err = t.home(current.Topic)
		return home, cmp.Or(change.Chat, current.Chat), err
	}
	home, err = t.home(MainChat)
	return home, change.Chat, err
}

// write saves the note, in another folder if the task goes to another topic. The schedule
// follows only after that, so that it stays one and the same task.
func (t *Tasks) write(ctx context.Context, note memory.Note, current Task, topic string, change Change) (string, error) {
	t.syncing.Lock()
	defer t.syncing.Unlock()
	switch {
	case current.Note == "":
		note.Place = folderOf(topic)
	case current.Topic != topic:
		path, err := t.free(folderOf(topic)+"/"+current.Slug, nil)
		if err != nil {
			return "", err
		}
		if err := t.move(ctx, current.Note, path); err != nil {
			return "", err
		}
		note.Path = path
	}
	path, _, err := t.folder.Save(ctx, note, memory.Source{By: cmp.Or(change.By, "owner")})
	if err == nil && change.Create != nil {
		t.mu.Lock()
		t.creates[path] = change.Create
		t.mu.Unlock()
	}
	return path, err
}

// free is a path that no note has, and that is not taken.
func (t *Tasks) free(base string, taken []string) (string, error) {
	for count := 1; ; count++ {
		path := base + ".md"
		if count > 1 {
			path = fmt.Sprintf("%s-%d.md", base, count)
		}
		if slices.Contains(taken, path) {
			continue
		}
		if _, err := t.folder.Read(path); errors.Is(err, fs.ErrNotExist) {
			return path, nil
		} else if err != nil {
			return "", err
		}
	}
}

func (t *Tasks) move(ctx context.Context, from, to string) error {
	if err := t.folder.Move(ctx, from, to); err != nil {
		return err
	}
	if err := t.schedules.MoveNote(ctx, from, to); err != nil {
		return err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	result, found := t.results[from]
	if !found {
		return nil
	}
	next := maps.Clone(t.results)
	delete(next, from)
	next[to] = result
	return t.saveResults(next)
}

// Pause stops a task until it is resumed with false.
func (t *Tasks) Pause(ctx context.Context, name string, paused bool) (Task, error) {
	return t.Set(ctx, Change{Task: name, State: map[bool]string{true: Paused, false: Active}[paused]})
}

// Remove deletes the note of a task, and with it the schedule.
func (t *Tasks) Remove(ctx context.Context, name, topic, from string) (Task, error) {
	task, err := t.find(name, topic)
	if err != nil {
		return Task{}, err
	}
	heard := t.chatsOf(task)
	if _, err := t.folder.Forget(ctx, task.Note, nil); err != nil {
		return Task{}, err
	}
	if err := t.Sync(ctx); err != nil {
		return Task{}, fmt.Errorf("the task is removed, but its schedule is not yet: %w", err)
	}
	t.tell(heard, task, from, "deleted")
	return task, nil
}

// ClearDone removes the notes of the tasks that are over.
func (t *Tasks) ClearDone(ctx context.Context) (int, error) {
	tasks, err := t.List(true)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, task := range tasks {
		if task.State != Done {
			continue
		}
		if _, err := t.folder.Forget(ctx, task.Note, nil); err != nil {
			return count, err
		}
		count++
	}
	return count, t.Sync(ctx)
}

// Create is what the apps send for a new task.
type Create struct {
	Title    string           `json:"title"`
	Prompt   string           `json:"prompt"`
	Timing   *schedule.Timing `json:"timing,omitempty"`
	When     string           `json:"when,omitempty"`
	AskFirst *bool            `json:"askFirst,omitempty"`
	Target   *schedule.Target `json:"target,omitempty"`
	// Topic is a slug. The task runs in that topic's chat, whatever Target says.
	Topic string `json:"topic,omitempty"`
}

// Patch is what the owner changes in an app.
type Patch struct {
	Title    *string          `json:"title,omitempty"`
	Prompt   *string          `json:"prompt,omitempty"`
	Timing   *schedule.Timing `json:"timing,omitempty"`
	When     *string          `json:"when,omitempty"`
	AskFirst *bool            `json:"askFirst,omitempty"`
	Target   *schedule.Target `json:"target,omitempty"`
	Active   *bool            `json:"active,omitempty"`
	// Topic moves the task to another topic. An empty one means the main chat.
	Topic *string `json:"topic,omitempty"`
}

type Edit struct {
	ID                string          `json:"id"`
	Action            string          `json:"action"`
	Patch             *Patch          `json:"patch,omitempty"`
	ExpectedUpdatedAt json.RawMessage `json:"expectedUpdatedAt,omitempty"`
}

// goes puts what an app says about the place of a task into a change.
func (c *Change) goes(target *schedule.Target) error {
	if target == nil {
		return nil
	}
	switch {
	case target.Kind == "session" && target.SessionID != "":
		c.Chat = target.SessionID
	case target.Kind == "new_once" && target.SessionID == "":
		c.Chat, c.Create = schedule.NewOnce, target.Create
	case target.Kind == "new" && target.SessionID == "":
		c.Chat, c.Create = schedule.NewEach, target.Create
	default:
		return schedule.ErrInvalid
	}
	return nil
}

func (c *Change) runs(timing *schedule.Timing) (err error) {
	if timing != nil {
		c.When = OnSchedule
		c.Times, err = timing.Times(clock.Now())
	}
	return err
}

// Make creates a task for an app.
func (t *Tasks) Make(ctx context.Context, request Create) (Row, error) {
	change := Change{Title: request.Title, Instructions: request.Prompt, When: request.When, AskFirst: request.AskFirst}
	if err := errors.Join(change.runs(request.Timing), change.goes(request.Target)); err != nil {
		return Row{}, err
	}
	if request.Topic != "" {
		change.Topic, change.Chat, change.Create = request.Topic, "", nil
	}
	return t.set(ctx, change)
}

func (t *Tasks) set(ctx context.Context, change Change) (Row, error) {
	task, err := t.Set(ctx, change)
	if err != nil {
		return Row{}, err
	}
	if task.Problem != "" {
		return Row{}, invalid("%s", task.Problem)
	}
	return t.Row(task.ID)
}

// Edit makes a change of the owner in an app. Removing one gives an empty row.
func (t *Tasks) Edit(ctx context.Context, request Edit) (Row, error) {
	row, err := t.Row(request.ID)
	if err != nil {
		return Row{}, err
	}
	if request.ExpectedUpdatedAt != nil {
		var expected string
		if err := json.Unmarshal(request.ExpectedUpdatedAt, &expected); err != nil {
			return Row{}, schedule.ErrInvalid
		}
		if expected != row.UpdatedAt {
			return Row{}, schedule.ErrConflict
		}
	}
	patch := request.Patch
	if request.Action == "delete" && patch == nil {
		_, err := t.Remove(ctx, row.Note, "", "")
		return Row{}, err
	}
	if request.Action != "update" || patch == nil || *patch == (Patch{}) {
		return Row{}, schedule.ErrInvalid
	}
	change := Change{Task: row.Note, AskFirst: patch.AskFirst}
	for _, text := range []struct {
		from *string
		to   *string
	}{{patch.Title, &change.Title}, {patch.Prompt, &change.Instructions}, {patch.When, &change.When}} {
		if text.from != nil {
			if *text.to = strings.TrimSpace(*text.from); *text.to == "" {
				return Row{}, schedule.ErrInvalid
			}
		}
	}
	if err := errors.Join(change.runs(patch.Timing), change.goes(patch.Target)); err != nil {
		return Row{}, err
	}
	if patch.Topic != nil {
		change.Topic, change.Chat, change.Create = cmp.Or(*patch.Topic, MainChat), "", nil
	}
	if patch.Active != nil {
		change.State = map[bool]string{true: Active, false: Paused}[*patch.Active]
	}
	slog.Info("task.edited", "note", row.Note)
	return t.set(ctx, change)
}
