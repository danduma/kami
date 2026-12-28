package proactive

import (
	"errors"
	"io/fs"
	"path/filepath"
	"testing"
	"time"

	"kami/harness/memory"
)

func TestLessonsAreKeptAndForgottenAsAWhole(t *testing.T) {
	store := &LessonStore{Path: filepath.Join(t.TempDir(), "lessons.json")}
	if at, err := store.LookedAt(); err != nil || !at.IsZero() {
		t.Fatalf("before the first look: %v %v", at, err)
	}
	for _, lesson := range []Lesson{
		{ID: "a", Title: "Short mails", Text: "Keep mails short.", State: LessonWaiting, Evidence: []Quote{{Text: "too long, Aunt Mirabel never reads that"}}},
		{ID: "b", Title: "Metric units", Text: "Use metric units.", State: LessonKept},
	} {
		if err := store.Add(t.Context(), lesson); err != nil {
			t.Fatal(err)
		}
	}
	now := time.UnixMilli(1_900_000_000_000)
	if err := store.Looked(now); err != nil {
		t.Fatal(err)
	}
	if err := store.Update("b", func(l *Lesson) { l.State = LessonUndone }); err != nil {
		t.Fatal(err)
	}
	if err := store.Update("c", func(*Lesson) {}); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a lesson that is not there: %v", err)
	}

	phrases, err := memory.NewPhrases([]string{"Aunt Mirabel never reads that"})
	if err != nil {
		t.Fatal(err)
	}
	cuts, err := store.PreviewForget(phrases)
	if err != nil || len(cuts) != 1 {
		t.Fatalf("what would go: %+v %v", cuts, err)
	}
	if _, _, err := store.ForgetApproved(phrases, nil); !errors.Is(err, memory.ErrChanged) {
		t.Fatalf("more than the owner saw: %v", err)
	}
	gone, waiting, err := store.ForgetApproved(phrases, cuts)
	if err != nil || len(gone) != 1 || len(waiting) != 1 || waiting[0] != "a" {
		t.Fatalf("what went: %+v %v %v", gone, waiting, err)
	}
	again := &LessonStore{Path: store.Path}
	rows, err := again.List()
	if err != nil || len(rows) != 1 || rows[0].State != LessonUndone {
		t.Fatalf("what is left: %+v %v", rows, err)
	}
	if at, err := again.LookedAt(); err != nil || !at.Equal(now) {
		t.Fatalf("up to when it looked: %v %v", at, err)
	}
}
