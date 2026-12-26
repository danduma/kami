package proactive

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/memory"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// Verdict is what the owner said about a message with a button.
type Verdict string

const (
	Welcome  Verdict = "good" // more like it
	Unwanted Verdict = "poor" // this one was not worth it
	Stop     Verdict = "stop" // no messages of this kind
)

const (
	// MaxFeedbackNote is in characters.
	MaxFeedbackNote = 1000
	feedbackKept    = 2000
)

var ErrInvalidFeedback = errors.New("feedback is good, poor or stop, with a note of at most 1000 characters")

// Feedback names a message and does not repeat it: its text stays in the chat, where the
// owner can have it forgotten. Note is in the owner's words.
type Feedback struct {
	SessionID     string    `json:"sessionId"`
	ChatMessageID string    `json:"messageId"`
	Verdict       Verdict   `json:"verdict"`
	Note          string    `json:"note,omitempty"`
	At            time.Time `json:"at"`
}

func (f Feedback) about(session, message string) bool {
	return f.SessionID == session && f.ChatMessageID == message
}

// FeedbackStore keeps what the owner said, on this Host only. It is evidence: the rules
// that Kami makes of it are ordinary preference notes, which the owner can edit.
type FeedbackStore struct {
	Path string
	mu   sync.Mutex
}

func (s *FeedbackStore) load() ([]Feedback, error) {
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var rows []Feedback
	err = json.Unmarshal(data, &rows)
	return rows, err
}

func (s *FeedbackStore) save(rows []Feedback) error {
	data, err := json.Marshal(rows[max(0, len(rows)-feedbackKept):])
	if err != nil {
		return err
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(s.Path)); err != nil {
		return err
	}
	return localstate.WritePrivate(s.Path, data)
}

// Set replaces what was said about the same message. An empty verdict takes it back.
func (s *FeedbackStore) Set(ctx context.Context, f Feedback) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	f.Note = strings.TrimSpace(f.Note)
	if f.SessionID == "" || f.ChatMessageID == "" || len([]rune(f.Note)) > MaxFeedbackNote ||
		!slices.Contains([]Verdict{"", Welcome, Unwanted, Stop}, f.Verdict) {
		return ErrInvalidFeedback
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.load()
	if err != nil {
		return err
	}
	rows = slices.DeleteFunc(rows, func(row Feedback) bool { return row.about(f.SessionID, f.ChatMessageID) })
	if f.Verdict != "" {
		rows = append(rows, f)
	}
	return s.save(rows)
}

// List gives the oldest first.
func (s *FeedbackStore) List() ([]Feedback, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.load()
}

// PreviewForget tells what ForgetApproved would take out of the notes.
func (s *FeedbackStore) PreviewForget(phrases memory.Phrases) ([]memory.NoteCut, error) {
	rows, err := s.List()
	_, gone := forgetFeedback(rows, phrases)
	return gone, err
}

// ForgetApproved removes the phrases. If there is more to remove than these cuts, nothing
// is changed and the error is memory.ErrChanged.
func (s *FeedbackStore) ForgetApproved(phrases memory.Phrases, cuts []memory.NoteCut) ([]memory.NoteCut, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.load()
	if err != nil {
		return nil, err
	}
	kept, gone := forgetFeedback(rows, phrases)
	if len(gone) == 0 {
		return nil, nil
	}
	if !memory.Approved(gone, cuts) {
		return nil, memory.ErrChanged
	}
	return gone, s.save(kept)
}

func forgetFeedback(rows []Feedback, phrases memory.Phrases) (kept []Feedback, gone []memory.NoteCut) {
	return memory.ForgetRows(rows, func(row *Feedback) memory.NoteCut {
		cut := memory.NoteCut{Path: "feedback:" + row.SessionID + "/" + row.ChatMessageID, Title: "Feedback of " + row.At.UTC().Format(time.DateOnly)}
		cut.Take(phrases, &row.Note)
		return cut
	})
}
