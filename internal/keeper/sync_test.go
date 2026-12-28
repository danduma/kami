package keeper

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTheSecondPassTakesWhatChanged(t *testing.T) {
	from, to := t.TempDir(), t.TempDir()
	set := func(name, text string, at time.Time) {
		t.Helper()
		path := filepath.Join(from, name)
		if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o700), os.WriteFile(path, []byte(text), 0o640), os.Chtimes(path, at, at)); err != nil {
			t.Fatal(err)
		}
	}
	sync := func() {
		t.Helper()
		if err := syncTree(t.Context(), from, to, []string{"left/out"}); err != nil {
			t.Fatal(err)
		}
	}
	old, now := time.Unix(1000, 0), time.Unix(2000, 0)
	set("chats.db", "one", old)
	set("chats.db-wal", "log", old)
	set("chats.db-shm", "memory", old)
	set("left/out/program", "large", old)
	set("left/kept", "small", old)
	set("a/deep/file", "text", old)
	if err := os.Symlink("chats.db", filepath.Join(from, "link")); err != nil {
		t.Fatal(err)
	}
	sync()
	// What nobody changed is not copied again, which is what makes the second pass short.
	if err := errors.Join(os.WriteFile(filepath.Join(to, "left/kept"), []byte("SMALL"), 0o640), os.Chtimes(filepath.Join(to, "left/kept"), old, old)); err != nil {
		t.Fatal(err)
	}
	set("chats.db", "two", now)
	if err := errors.Join(os.Remove(filepath.Join(from, "chats.db-wal")), os.RemoveAll(filepath.Join(from, "a")), os.Remove(filepath.Join(from, "link")), os.Mkdir(filepath.Join(from, "link"), 0o700)); err != nil {
		t.Fatal(err)
	}
	set("a", "now a file", now)
	sync()
	for name, want := range map[string]string{"chats.db": "two", "chats.db-wal": "", "chats.db-shm": "", "left/out/program": "", "left/kept": "SMALL", "a": "now a file"} {
		text, err := os.ReadFile(filepath.Join(to, name))
		if string(text) != want || want == "" != errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s is %q (%v), want %q", name, text, err, want)
		}
	}
	if info, err := os.Stat(filepath.Join(to, "link")); err != nil || !info.IsDir() {
		t.Error("a link did not become a folder")
	}
}
