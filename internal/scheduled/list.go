package scheduled

import (
	"cmp"
	"slices"

	"kami/harness/schedule"
)

// List gives all tasks by the paths of their notes. Those of archived topics are left out
// unless they are asked for.
func (t *Tasks) List(includeArchived bool) ([]Task, error) {
	tasks, _, err := t.list(includeArchived)
	return tasks, err
}

func (t *Tasks) list(includeArchived bool) ([]Task, map[string]schedule.Entry, error) {
	tasks, places, _, err := t.read()
	if err != nil {
		return nil, nil, err
	}
	catalog, err := t.schedules.Catalog()
	if err != nil {
		return nil, nil, err
	}
	entries := map[string]schedule.Entry{} // by note
	for _, entry := range catalog {
		if entry.Note != "" {
			entries[entry.Note] = entry
		}
	}
	if !includeArchived {
		tasks = slices.DeleteFunc(tasks, func(task Task) bool { return places[task.Topic].Archived })
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	for i := range tasks {
		task := &tasks[i]
		entry, scheduled := entries[task.Note]
		task.ID = cmp.Or(task.ID, entry.Record.ID, provisionalID(task.Note))
		if scheduled && entry.Status == "active" && task.State == Active {
			task.NextRun = entry.ScheduledAtLocal
		}
		task.Problem = cmp.Or(task.Problem, t.problems[task.Note])
		if result, ok := t.results[task.Note]; ok {
			task.Last = &result
		}
	}
	return tasks, entries, nil
}

// Titles names all tasks by their ids.
func (t *Tasks) Titles() (map[string]string, error) {
	tasks, err := t.List(true)
	titles := map[string]string{}
	for _, task := range tasks {
		titles[task.ID] = cmp.Or(task.Title, task.Slug)
	}
	return titles, err
}

// News lists the tasks that the background Agent does when something comes in.
func (t *Tasks) News() ([]Task, error) {
	tasks, err := t.List(false)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(tasks, func(task Task) bool {
		return task.When != OnNews || task.State != Active || task.Problem != ""
	}), nil
}

// Row is a task as the apps show it. Its status is what holds, so one with a problem rests.
type Row struct {
	schedule.Entry
	When     string  `json:"when"`
	AskFirst bool    `json:"askFirst"`
	Problem  string  `json:"problem,omitempty"`
	Last     *Result `json:"lastResult,omitempty"`
	// Resting says that its topic is in the archive.
	Resting bool `json:"resting,omitempty"`
}

// Rows gives all tasks for the apps, with their times in the simplest words. A task that
// waits for news has no next time.
func (t *Tasks) Rows() ([]Row, error) {
	tasks, entries, err := t.list(true)
	if err != nil {
		return nil, err
	}
	rows := make([]Row, 0, len(tasks))
	for _, task := range tasks {
		row, err := t.row(task, entries)
		if err != nil {
			return nil, err
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func (t *Tasks) row(task Task, entries map[string]schedule.Entry) (Row, error) {
	topic, err := t.home(task.Topic)
	if err != nil && task.Problem == "" {
		return Row{}, err
	}
	entry, scheduled := entries[task.Note]
	if !scheduled {
		entry = schedule.Entry{Note: task.Note}
		if task.Topic != MainChat {
			entry.Topic = task.Topic
		}
		if task.Chat != schedule.NewOnce && task.Chat != schedule.NewEach {
			entry.SessionID = cmp.Or(task.Chat, topic.SessionID)
			entry.Target = &schedule.Target{Kind: "session", SessionID: entry.SessionID}
		}
		entry.Record = schedule.Record{ID: task.ID, Kind: "rrule", RRule: task.Times}
		if task.When == OnNews {
			entry.Record = schedule.Record{ID: task.ID, Kind: OnNews}
		}
	}
	entry.Record = entry.Record.Plain()
	entry.Record.Title, entry.Record.Prompt = task.Title, task.Instructions
	switch {
	case task.State == Done:
		entry.Status = "ended"
	case task.State == Paused, task.Problem != "", topic.Archived:
		entry.Status = "paused"
	default:
		entry.Status = "active"
	}
	return Row{Entry: entry, When: task.When, AskFirst: task.AskFirst, Problem: task.Problem, Last: task.Last, Resting: topic.Archived}, nil
}

// Row gives one task by its id.
func (t *Tasks) Row(id string) (Row, error) {
	tasks, entries, err := t.list(true)
	if err != nil {
		return Row{}, err
	}
	for _, task := range tasks {
		if task.ID == id {
			return t.row(task, entries)
		}
	}
	return Row{}, schedule.ErrNotFound
}
