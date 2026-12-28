package keeper

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func put(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

// picture describes everything in a folder that a restore has to bring back.
func picture(t *testing.T, root string) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		name, _ := filepath.Rel(root, path)
		text := ""
		switch {
		case info.Mode()&fs.ModeSymlink != 0:
			text, err = os.Readlink(path)
		case info.Mode().IsRegular():
			var data []byte
			data, err = os.ReadFile(path)
			text = string(data)
		}
		out[name] = fmt.Sprintf("%s %s %s", info.Mode(), info.ModTime().UTC().Format(time.RFC3339), text)
		if info.Mode()&fs.ModeSymlink != 0 {
			out[name] = "link " + text // its time is of no use to anyone
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func same(t *testing.T, got, want map[string]string) {
	t.Helper()
	for name := range maps.Keys(want) {
		if got[name] != want[name] {
			t.Errorf("%s is %.120q, want %.120q", name, got[name], want[name])
		}
	}
	for name := range maps.Keys(got) {
		if _, ok := want[name]; !ok {
			t.Errorf("%s should not be there", name)
		}
	}
}

// openNotes makes a database whose newest rows are only in its log, as after a power cut.
func openNotes(t *testing.T, path string, rows ...string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec("CREATE TABLE IF NOT EXISTS notes(text)"); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if _, err := db.Exec("INSERT INTO notes VALUES(?)", row); err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func readNotes(t *testing.T, path string) string {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var out string
	if err := db.QueryRow("SELECT group_concat(text) FROM notes").Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestACopyBringsTheDataBack(t *testing.T) {
	data, copies, now := t.TempDir(), filepath.Join(t.TempDir(), "copies"), time.Now()
	put(t, data, map[string]string{
		"workspaces/apps/list.json": "apps", ".dsh/sessions/one.jsonl": "chat", ".dsh/memories/me/likes.md": "tea", "home/.local/share/kami/browsers/a/default/Cookies": "signed in",
		".dsh/agents/agents.json": "old accounts", ".dsh/agents/installs/claude/1/claude": "old program", ".dsh/self/source.git/HEAD": "old change", ".dsh/speech-models/en": "model",
	})
	for name, mode := range map[string]os.FileMode{"workspaces/apps/list.json": 0o751, ".dsh/sessions": 0o700, "workspaces": 0o711} {
		if err := os.Chmod(filepath.Join(data, name), mode); err != nil {
			t.Fatal(err)
		}
	}
	old := now.Add(-48 * time.Hour).Truncate(time.Second)
	if err := errors.Join(os.Symlink("/kami/apps/node_modules", filepath.Join(data, "home/modules")), os.Link(filepath.Join(data, ".dsh/sessions/one.jsonl"), filepath.Join(data, "home/same")),
		os.Chtimes(filepath.Join(data, ".dsh/memories/me/likes.md"), old, old), os.Chtimes(filepath.Join(data, ".dsh/memories"), old, old)); err != nil {
		t.Fatal(err)
	}
	open := openNotes(t, filepath.Join(data, ".dsh/notes.sqlite"), "first", "second")
	defer open.Close()

	before := picture(t, data)
	record, err := MakeCopy(t.Context(), data, copies, "one", leftOut, now)
	if err != nil || record.Files == 0 || len(record.Damaged) != 0 {
		t.Fatalf("%+v %v", record, err)
	}
	same(t, picture(t, data), before) // Copying changes nothing.
	if _, err := os.Stat(filepath.Join(copies, "one", copyData, ".dsh/agents/installs")); !os.IsNotExist(err) {
		t.Fatal("programs are in the copy")
	}

	// A newer version wrote more, and stopped with rows that are only in the log.
	open.Close()
	put(t, data, map[string]string{".dsh/memories/me/likes.md": "coffee", ".dsh/memories/new.md": "new", ".dsh/agents/installs/claude/2/claude": "new program", ".dsh/self/source.git/HEAD": "new change"})
	newer := openNotes(t, filepath.Join(data, ".dsh/notes.sqlite"), "third")
	defer newer.Close()

	for range 2 { // It can be repeated after an interruption.
		if err := LoadCopy(t.Context(), copies, "one", data, leftOut); err != nil {
			t.Fatal(err)
		}
	}
	after := picture(t, data)
	kept := []string{".dsh/agents/installs", ".dsh/self", ".dsh/speech-models"}
	for name := range maps.Clone(after) {
		for _, folder := range kept {
			if name == folder || strings.HasPrefix(name, folder+"/") {
				delete(after, name)
			}
		}
	}
	for name := range maps.Clone(before) {
		for _, folder := range kept {
			if name == folder || strings.HasPrefix(name, folder+"/") {
				delete(before, name)
			}
		}
	}
	same(t, after, before)
	for name, want := range map[string]string{".dsh/agents/installs/claude/2/claude": "new program", ".dsh/self/source.git/HEAD": "new change", ".dsh/speech-models/en": "model"} {
		if text, err := os.ReadFile(filepath.Join(data, name)); err != nil || string(text) != want {
			t.Errorf("%s: %q %v", name, text, err)
		}
	}
	one, _ := os.Stat(filepath.Join(data, ".dsh/sessions/one.jsonl"))
	two, _ := os.Stat(filepath.Join(data, "home/same"))
	if !os.SameFile(one, two) {
		t.Error("one file with two names became two files")
	}
	if got := readNotes(t, filepath.Join(data, ".dsh/notes.sqlite")); got != "first,second" {
		t.Errorf("the database has %q", got)
	}
}

func TestACopyIsWholeOrNotThere(t *testing.T) {
	data, copies := t.TempDir(), t.TempDir()
	put(t, data, map[string]string{"a": "text", "b/c": "more"})
	real := freeSpace
	t.Cleanup(func() { freeSpace = real })
	freeSpace = func(string) (uint64, error) { return reserve + 3, nil }
	var missing NoRoom
	if _, err := MakeCopy(t.Context(), data, copies, "one", nil, time.Now()); !errors.As(err, &missing) || missing.Missing != 5 {
		t.Fatal(missing, err)
	}
	freeSpace = real
	stopped, stop := context.WithCancel(t.Context())
	stop()
	if _, err := MakeCopy(stopped, data, copies, "one", nil, time.Now()); err == nil {
		t.Fatal("no error")
	}
	if err := os.MkdirAll(filepath.Join(copies, "one"+unfinished, "data"), 0o700); err != nil { // from a power cut
		t.Fatal(err)
	}
	if err := LoadCopy(t.Context(), copies, "one"+unfinished, data, nil); err == nil {
		t.Fatal("loaded an unfinished copy")
	}
	if _, err := MakeCopy(t.Context(), data, copies, "one", nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	if left, err := os.ReadDir(copies); err != nil || len(left) != 1 || left[0].Name() != "one" {
		t.Fatal(left, err)
	}
	// A copy that lost something must not cost the data that is there.
	if err := os.Remove(filepath.Join(copies, "one", copyData, "b/c")); err != nil {
		t.Fatal(err)
	}
	if err := LoadCopy(t.Context(), copies, "one", data, nil); err == nil {
		t.Fatal("loaded a damaged copy")
	}
	if text, err := os.ReadFile(filepath.Join(data, "b/c")); err != nil || string(text) != "more" {
		t.Fatal("the data was removed for a damaged copy")
	}
}

func TestACopySaysWhichDatabaseWasDamagedBefore(t *testing.T) {
	data := t.TempDir()
	put(t, data, map[string]string{"broken.sqlite": "SQLite format 3\x00" + strings.Repeat("x", 5000)})
	openNotes(t, filepath.Join(data, "good.sqlite"), "fine").Close()
	record, err := MakeCopy(t.Context(), data, t.TempDir(), "one", nil, time.Now())
	if err != nil || len(record.Damaged) != 1 || !strings.HasPrefix(record.Damaged[0], "broken.sqlite: ") {
		t.Fatalf("%+v %v", record, err)
	}
}
