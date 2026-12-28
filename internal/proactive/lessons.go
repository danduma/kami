package proactive

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"kami/harness/memory"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// States of a lesson.
const (
	LessonWaiting = "waiting" // for the owner
	LessonKept    = "kept"
	LessonRefused = "refused"
	LessonUndone  = "undone"
	LessonFailed  = "failed" // allowed, but the note could not be changed
)

// Kinds of a lesson.
const (
	LessonRule   = "rule"   // a preference
	LessonHow    = "how"    // how to do a job that comes again, as a note of its own
	LessonChange = "change" // other words for something that a note says
)

const lessonsKept = 300

// Quote is something that the owner wrote, and where.
type Quote struct {
	SessionID string `json:"sessionId"`
	Seq       uint64 `json:"seq"`
	Text      string `json:"text"`
	At        int64  `json:"at"` // Unix milliseconds
}

// Lesson is something that Kami suggests to do differently from now on. It changes nothing
// until the owner saves it. Then it is an ordinary note, and this is what undoes it.
type Lesson struct {
	ID string `json:"id"`
	// Request is the approval that saved it.
	Request string `json:"request,omitempty"`
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	// Place is where a new note or rule goes, and Path the note that has it.
	Place string `json:"place,omitempty"`
	Path  string `json:"path,omitempty"`
	Old   string `json:"old,omitempty"` // what the note said there before
	Text  string `json:"text"`
	// Added is what the note got, word for word.
	Added    string  `json:"added,omitempty"`
	Why      string  `json:"why"`
	Evidence []Quote `json:"evidence"`
	State    string  `json:"state"`
	At       int64   `json:"at"`
	EndedAt  int64   `json:"endedAt,omitempty"`
}

type lessonFile struct {
	LookedAt int64    `json:"lookedAt,omitempty"`
	Lessons  []Lesson `json:"lessons"`
}

// LessonStore keeps what was suggested and what the owner said to it, so that nothing is
// suggested twice and everything can be undone.
type LessonStore struct {
	Path string
	mu   sync.Mutex
}

func (s *LessonStore) load() (file lessonFile, err error) {
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	return file, json.Unmarshal(data, &file)
}

func (s *LessonStore) save(file lessonFile) error {
	file.Lessons = file.Lessons[max(0, len(file.Lessons)-lessonsKept):]
	data, err := json.Marshal(file)
	if err != nil {
		return err
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(s.Path)); err != nil {
		return err
	}
	return localstate.WritePrivate(s.Path, data)
}

func (s *LessonStore) change(edit func(*lessonFile) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.load()
	if err != nil {
		return err
	}
	if err := edit(&file); err != nil {
		return err
	}
	return s.save(file)
}

// List gives the oldest first.
func (s *LessonStore) List() ([]Lesson, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.load()
	return file.Lessons, err
}

// Get gives fs.ErrNotExist for a lesson that is not there, or that was forgotten.
func (s *LessonStore) Get(id string) (Lesson, error) {
	rows, err := s.List()
	if err != nil {
		return Lesson{}, err
	}
	if at := slices.IndexFunc(rows, func(l Lesson) bool { return l.ID == id }); at >= 0 {
		return rows[at], nil
	}
	return Lesson{}, fs.ErrNotExist
}

func (s *LessonStore) Add(ctx context.Context, lesson Lesson) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.change(func(file *lessonFile) error { file.Lessons = append(file.Lessons, lesson); return nil })
}

// Update changes one lesson. Without it the error is fs.ErrNotExist.
func (s *LessonStore) Update(id string, edit func(*Lesson)) error {
	return s.change(func(file *lessonFile) error {
		at := slices.IndexFunc(file.Lessons, func(l Lesson) bool { return l.ID == id })
		if at < 0 {
			return fs.ErrNotExist
		}
		edit(&file.Lessons[at])
		return nil
	})
}

// LookedAt is up to when the chats were looked through.
func (s *LessonStore) LookedAt() (time.Time, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.load()
	if err != nil || file.LookedAt == 0 {
		return time.Time{}, err
	}
	return time.UnixMilli(file.LookedAt), nil
}

func (s *LessonStore) Looked(at time.Time) error {
	return s.change(func(file *lessonFile) error { file.LookedAt = at.UnixMilli(); return nil })
}

// PreviewForget tells what ForgetApproved would remove.
func (s *LessonStore) PreviewForget(phrases memory.Phrases) ([]memory.NoteCut, error) {
	rows, err := s.List()
	_, gone := forgetLessons(rows, phrases)
	return gone, err
}

// ForgetApproved removes the lessons that hold one of the phrases, and names those that were
// still waiting. If there are more than these cuts, nothing is changed and the error is
// memory.ErrChanged.
func (s *LessonStore) ForgetApproved(phrases memory.Phrases, cuts []memory.NoteCut) (gone []memory.NoteCut, waiting []string, err error) {
	err = s.change(func(file *lessonFile) error {
		var kept []Lesson
		kept, gone = forgetLessons(file.Lessons, phrases)
		if !memory.Approved(gone, cuts) {
			gone = nil
			return memory.ErrChanged
		}
		for _, lesson := range file.Lessons {
			if lesson.State == LessonWaiting && !slices.ContainsFunc(kept, func(l Lesson) bool { return l.ID == lesson.ID }) {
				waiting = append(waiting, lesson.ID)
			}
		}
		file.Lessons = kept
		return nil
	})
	return gone, waiting, err
}

// A lesson with a hole in it is none, so it goes as a whole.
func forgetLessons(rows []Lesson, phrases memory.Phrases) (kept []Lesson, gone []memory.NoteCut) {
	return memory.ForgetRows(rows, func(row *Lesson) memory.NoteCut {
		cut := memory.NoteCut{Path: "lesson:" + row.ID, Title: "Something that Kami suggested on " + time.UnixMilli(row.At).UTC().Format(time.DateOnly)}
		texts := []string{row.Title, row.Text, row.Old, row.Added, row.Why}
		for _, quote := range row.Evidence {
			texts = append(texts, quote.Text)
		}
		if slices.ContainsFunc(texts, phrases.In) {
			cut.TakeAll(texts...)
		}
		return cut
	})
}
