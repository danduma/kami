package memory

import (
	"errors"
	"io/fs"
	"testing"
)

func TestReplaceChangesOnlyWhatStillStandsThereOnce(t *testing.T) {
	f := NewFolder(t.TempDir())
	if err := f.Prepare(); err != nil {
		t.Fatal(err)
	}
	source := Source{By: "kami/test"}
	path, _, err := f.Save(t.Context(), Note{Place: "me", Type: "Preference", Title: "Short answers", Body: "Answer in two sentences."}, source)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.Save(t.Context(), Note{Place: "me", Type: "Preference", Title: "Numbers first", Body: "Begin with the numbers."}, source); err != nil {
		t.Fatal(err)
	}
	if err := f.Replace(t.Context(), source, path, "Answer in two sentences.", "Answer in three sentences."); err != nil {
		t.Fatal(err)
	}
	note, err := f.Read(path)
	if err != nil {
		t.Fatal(err)
	}
	if want := "## Short answers\n\nAnswer in three sentences.\n\n## Numbers first\n\nBegin with the numbers."; note.Text() != want {
		t.Fatalf("the note says %q", note.Text())
	}
	if err := f.Replace(t.Context(), source, path, "## Short answers\n\nAnswer in three sentences.", ""); err != nil {
		t.Fatal(err)
	}
	if note, _ = f.Read(path); note.Text() != "## Numbers first\n\nBegin with the numbers." {
		t.Fatalf("the rest says %q", note.Text())
	}
	for _, gone := range []string{"Answer in three sentences.", "", "the"} { // It is not there, says nothing, or is there more than once.
		if gone == "the" {
			if _, _, err := f.Save(t.Context(), Note{Path: path, Add: "And the rest after the numbers."}, source); err != nil {
				t.Fatal(err)
			}
		}
		if err := f.Replace(t.Context(), source, path, gone, "x"); !errors.Is(err, ErrChanged) {
			t.Fatalf("%q: %v", gone, err)
		}
	}
	if err := f.Replace(t.Context(), source, "me/nothing.md", "a", "b"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal(err)
	}
}
