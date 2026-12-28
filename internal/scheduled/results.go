package scheduled

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"

	"kami/harness/schedule"
	"kami/internal/localstate"
)

// Result is what came of a task the last time.
type Result struct {
	At        string `json:"at"`
	Outcome   string `json:"outcome"` // completed or failed
	SessionID string `json:"sessionId,omitempty"`
	MessageID string `json:"messageId,omitempty"`
	Seq       uint64 `json:"seq,omitempty"`
	Text      string `json:"text,omitempty"`
	Error     string `json:"error,omitempty"`
}

const maxResult = 2000

func (t *Tasks) save(name string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return localstate.WritePrivate(filepath.Join(t.dir, name), append(data, '\n'))
}

// saveResults runs with mu held.
func (t *Tasks) saveResults(results map[string]Result) error {
	if err := t.save(resultsFile, results); err != nil {
		return err
	}
	t.results = results
	return nil
}

// Record keeps what came of a task.
func (t *Tasks) Record(path string, result Result) error {
	path = t.now(path)
	if _, _, ok := place(path); !ok {
		return fmt.Errorf("scheduled task %q: %w", path, os.ErrNotExist)
	}
	if letters := []rune(result.Text); len(letters) > maxResult {
		result.Text = string(letters[:maxResult]) + "…"
	}
	t.mu.Lock()
	next := maps.Clone(t.results)
	next[path] = result
	err := t.saveResults(next)
	t.mu.Unlock()
	if err != nil {
		return err
	}
	slog.Info("task."+result.Outcome, "note", path, "session", result.SessionID, "error", result.Error)
	t.schedules.Touch()
	return nil
}

// Reminded names the tasks that a schedule message asks for.
func (t *Tasks) Reminded(text string) []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	var paths []string
	for _, id := range schedule.Delivered(text) {
		if path := t.paths[id]; path != "" {
			paths = append(paths, path)
		}
	}
	return paths
}

// now is where a note is that had another path before the carry-over. Work that began
// before then still names the old one.
func (t *Tasks) now(path string) string {
	t.mu.Lock()
	defer t.mu.Unlock()
	if to := t.moved[path]; to != "" {
		return to
	}
	return path
}

func (t *Tasks) named(path string) (Task, error) {
	note, err := t.folder.Read(t.now(path))
	if err != nil {
		return Task{}, err
	}
	task, ok := taskOf(note)
	if !ok {
		return Task{}, os.ErrNotExist
	}
	return task, nil
}

// AskFirst reports whether one of these tasks wants the owner asked before every change.
func (t *Tasks) AskFirst(paths []string) bool {
	return slices.ContainsFunc(paths, func(path string) bool {
		task, err := t.named(path)
		return err == nil && task.AskFirst
	})
}

// IDs gives the ids of these tasks in the same order. It is empty for one that is gone.
func (t *Tasks) IDs(paths []string) []string {
	ids := make([]string, len(paths))
	for i, path := range paths {
		if task, err := t.named(path); err == nil {
			ids[i] = task.ID
		}
	}
	return ids
}

// Gone reports whether the note of a task cannot be read any more.
func (t *Tasks) Gone(path string) bool {
	_, err := t.named(path)
	return err != nil
}

// Chat is the chat that all of these tasks are in. It is empty if they are in several, in
// the main chat or in none.
func (t *Tasks) Chat(paths []string) string {
	common := ""
	for _, path := range paths {
		slug, _, _ := place(t.now(path))
		chat := ""
		if topic, err := t.topics.Get(slug); err == nil {
			chat = topic.SessionID
		}
		if task, err := t.named(path); err == nil && task.Chat != "" && task.Chat != schedule.NewOnce && task.Chat != schedule.NewEach {
			chat = task.Chat
		}
		if chat == "" || common != "" && chat != common {
			return ""
		}
		common = chat
	}
	return common
}
