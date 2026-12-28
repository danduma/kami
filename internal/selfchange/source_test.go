package selfchange

import (
	"archive/tar"
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func archiveOf(files map[string]string) io.Reader {
	fail := func(err error) {
		if err != nil {
			panic(err)
		}
	}
	var out bytes.Buffer
	writer := tar.NewWriter(&out)
	for name, text := range files {
		entry := &tar.Header{Name: name, Mode: 0o644, Size: int64(len(text)), Typeflag: tar.TypeReg}
		if target, link := strings.CutPrefix(text, "-> "); link {
			entry.Typeflag, entry.Linkname, entry.Size = tar.TypeSymlink, target, 0
			text = ""
		}
		fail(writer.WriteHeader(entry))
		_, err := writer.Write([]byte(text))
		fail(err)
	}
	fail(writer.Close())
	return &out
}

func put(t *testing.T, path, text string) {
	t.Helper()
	if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o700), os.WriteFile(path, []byte(text), 0o700)); err != nil {
		t.Fatal(err)
	}
}

func lines(first, last string) string {
	return first + strings.Repeat("\nthe same", 20) + "\n" + last + "\n"
}

func released(t *testing.T, s *Source, name string, files map[string]string) string {
	t.Helper()
	commit, err := s.Release(t.Context(), name, archiveOf(files))
	if err != nil {
		t.Fatal(err)
	}
	return commit
}

// made is a change to one file.
func made(t *testing.T, s *Source, id, base, name, text string) Span {
	t.Helper()
	folder, err := s.Open(t.Context(), id, base)
	if err != nil {
		t.Fatal(err)
	}
	put(t, filepath.Join(folder, name), text)
	tip, files, err := s.Take(t.Context(), id, base, "A change")
	if err != nil || !slices.Equal(files, []string{name}) {
		t.Fatalf("files %q, %v", files, err)
	}
	return Span{id, base, tip}
}

func content(t *testing.T, s *Source, commit, name string) string {
	t.Helper()
	out, err := s.git(t.Context(), nil, nil, "show", commit+":"+name)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestChangesArePutOnARelease(t *testing.T) {
	s := NewSource(t.TempDir())
	one := map[string]string{"main.go": lines("one", "two"), "other.go": "other\n", "link": "-> main.go"}
	release := released(t, s, "a", one)
	if again := released(t, s, "again", one); again != release {
		t.Fatal("the same source gave two commits")
	}
	if known, err := s.Released(t.Context(), "a"); err != nil || known != release {
		t.Fatalf("%q %v", known, err)
	}
	if none, err := s.Released(t.Context(), "b"); err != nil || none != "" {
		t.Fatalf("%q %v", none, err)
	}
	first := made(t, s, "first", release, "main.go", lines("ONE", "two"))
	second := made(t, s, "second", first.Tip, "main.go", lines("ONE", "TWO"))
	both, _, err := s.Compose(t.Context(), release, []Span{first, second})
	if err != nil || both != second.Tip {
		t.Fatalf("%q %v", both, err)
	}
	// Without the first one, the second still fits.
	alone, _, err := s.Compose(t.Context(), release, []Span{second})
	if err != nil || content(t, s, alone, "main.go") != lines("one", "TWO") {
		t.Fatalf("%v", err)
	}
	next := released(t, s, "b", map[string]string{"main.go": lines("zero\none", "two"), "other.go": "newer\n"})
	if _, _, err := s.Compose(t.Context(), next, []Span{second}); err != nil {
		t.Fatal(err)
	}
	var conflict Conflict
	if _, _, err := s.Compose(t.Context(), next, []Span{first}); !errors.As(err, &conflict) || conflict.ID != "first" || !slices.Equal(conflict.Files, []string{"main.go"}) {
		t.Fatalf("%+v %v", conflict, err)
	}
	if text, err := s.Diff(t.Context(), release, first.Tip, 1<<20); err != nil || !strings.Contains(text, "-one\n+ONE") {
		t.Fatalf("%s %v", text, err)
	}
	archive := filepath.Join(t.TempDir(), "source.tar")
	if err := s.Archive(t.Context(), first.Tip, archive); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if back, err := s.Release(t.Context(), "back", file); err != nil {
		t.Fatal(err)
	} else if files, err := s.Files(t.Context(), back, first.Tip); err != nil || len(files) != 0 {
		t.Fatalf("the archive differs in %q, %v", files, err)
	}
}

// What an agent leaves in its folder is only read.
func TestNothingInTheFolderOfAChangeIsRun(t *testing.T) {
	s, proof := NewSource(t.TempDir()), filepath.Join(t.TempDir(), "ran")
	base := released(t, s, "a", map[string]string{"main.go": "one\n", ".gitignore": "node_modules/\n"})
	folder, err := s.Open(t.Context(), "one", base)
	if err != nil {
		t.Fatal(err)
	}
	program := "#!/bin/sh\necho \"$0\" >>" + proof + "\ncat\n"
	for _, hook := range []string{"pre-commit", "post-commit", "post-index-change", "reference-transaction", "monitor"} {
		put(t, filepath.Join(folder, ".git", "hooks", hook), program)
	}
	hooks := filepath.Join(folder, ".git", "hooks")
	put(t, filepath.Join(folder, ".git", "config"), "[core]\n\tfsmonitor = "+hooks+"/monitor\n\thooksPath = "+hooks+"\n[filter \"x\"]\n\tclean = "+hooks+"/monitor\n\tsmudge = "+hooks+"/monitor\n[diff]\n\texternal = "+hooks+"/monitor\n")
	put(t, filepath.Join(folder, ".gitattributes"), "* filter=x diff=x\n")
	put(t, filepath.Join(folder, "main.go"), "two\n")
	put(t, filepath.Join(folder, "node_modules", "a", "index.js"), "left out")
	secret := filepath.Join(t.TempDir(), "secret")
	put(t, secret, "a secret")
	if err := os.Symlink(secret, filepath.Join(folder, "borrowed")); err != nil {
		t.Fatal(err)
	}
	tip, files, err := s.Take(t.Context(), "one", base, "A change")
	if err != nil || !slices.Equal(files, []string{".gitattributes", "borrowed", "main.go"}) {
		t.Fatalf("%q %v", files, err)
	}
	if text, err := s.Diff(t.Context(), base, tip, 1<<20); err != nil || strings.Contains(text, "a secret") {
		t.Fatalf("a link was followed: %s %v", text, err)
	}
	if ran, err := os.ReadFile(proof); err == nil {
		t.Fatalf("a program of the folder ran: %s", ran)
	}
	if _, err := s.git(t.Context(), nil, nil, "clone", "--quiet", s.repository(), filepath.Join(folder, "inner")); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Take(t.Context(), "one", base, "A change"); err == nil || !strings.Contains(err.Error(), "inner") {
		t.Fatalf("another repository was taken over: %v", err)
	}
}

func TestAnArchiveCannotWriteElsewhere(t *testing.T) {
	for _, files := range []map[string]string{
		{"../outside": "x"}, {"/outside": "x"},
	} {
		if err := unpack(archiveOf(files), t.TempDir()); err == nil {
			t.Errorf("%v was unpacked", files)
		}
	}
	folder, outside := t.TempDir(), t.TempDir()
	if err := unpack(archiveOf(map[string]string{"way": "-> " + outside, "way/file": "x"}), folder); err == nil {
		t.Error("a file went through a link")
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatal("something was written outside")
	}
}
