package documents

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	sessionformat "kami/harness/session"
)

func write(t *testing.T, path, text string, at int64) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, time.UnixMilli(at), time.UnixMilli(at)); err != nil {
		t.Fatal(err)
	}
}

func files(paths ...string) (out []sessionformat.PresentedFile) {
	for _, path := range paths {
		out = append(out, sessionformat.PresentedFile{Path: path})
	}
	return out
}

func names(s *Store) string {
	var out []string
	for _, row := range s.Recent() {
		out = append(out, row.Name)
	}
	return strings.Join(out, " ")
}

func TestRecentIsNewestFirstAndSurvivesARestart(t *testing.T) {
	folder, path := t.TempDir(), filepath.Join(t.TempDir(), "storages", "documents.json")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"a.md", "b.md", "c.md"} {
		write(t, filepath.Join(folder, name), name, 1)
	}
	if err := s.Add(Delivery{Chat: "one", Folder: folder, At: 1000, Files: files("a.md")}, Delivery{Chat: "two", Folder: folder, At: 2000, Files: files(filepath.Join(folder, "b.md"), "c.md", "../outside.md", "never-made.md")}); err != nil {
		t.Fatal(err)
	}
	if got := names(s); got != "b.md c.md a.md" {
		t.Fatalf("got %q", got)
	}
	// Handed over again: one row, at the top, from the chat that did it last.
	if err := s.Add(Delivery{Chat: "three", Folder: folder, At: 3000, Files: files("a.md")}); err != nil {
		t.Fatal(err)
	}
	// What was collected late does not replace what is newer.
	if err := s.Collect([]Delivery{{Chat: "one", Folder: folder, At: 1000, Files: files("a.md")}}); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(folder, "c.md"), "edited", 2500)
	if err := os.Remove(filepath.Join(folder, "b.md")); err != nil {
		t.Fatal(err)
	}
	if s, err = Open(path); err != nil {
		t.Fatal(err)
	}
	if got := names(s); got != "a.md c.md" || s.Recent()[0].Chat != "three" || !s.Collected() {
		t.Fatalf("got %q, %+v", got, s.Recent())
	}
}

func TestHTTPPagesAndDownloads(t *testing.T) {
	folder := t.TempDir()
	s, err := Open(filepath.Join(t.TempDir(), "documents.json"))
	if err != nil {
		t.Fatal(err)
	}
	for i := range pageSize + 1 {
		name := strconv.Itoa(i) + ".html"
		write(t, filepath.Join(folder, name), "text "+name, 1)
		if err := s.Add(Delivery{Chat: "gone", Folder: folder, At: int64(1000 + i), Files: files(name)}); err != nil {
			t.Fatal(err)
		}
	}
	handler := Handler{Store: s, Place: func(d *Document) { d.Chat = "" }}
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		return w
	}
	var page struct {
		Documents  []Document
		NextOffset int
	}
	if err := json.Unmarshal(get(Path).Body.Bytes(), &page); err != nil || len(page.Documents) != pageSize || page.NextOffset != pageSize || page.Documents[0].Chat != "" {
		t.Fatalf("%v, %d rows, next %d", err, len(page.Documents), page.NextOffset)
	}
	first := page.Documents[0]
	page.NextOffset = 0
	if err := json.Unmarshal(get(Path+"?offset=100").Body.Bytes(), &page); err != nil || len(page.Documents) != 1 || page.NextOffset != 0 {
		t.Fatalf("%v, %+v", err, page)
	}
	w := get(Path + "/" + first.ID + "/content")
	if w.Code != 200 || w.Body.String() != "text 100.html" || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("%d %q %v", w.Code, w.Body, w.Header())
	}
	// Replaced by a link that leads out of the folder.
	secret := filepath.Join(t.TempDir(), "secret")
	write(t, secret, "secret", 1)
	if err := os.Remove(first.Path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, first.Path); err != nil {
		t.Fatal(err)
	}
	for path, code := range map[string]int{Path + "/" + first.ID + "/content": 404, Path + "/missing/content": 404, Path + "?offset=-1": 400} {
		if w := get(path); w.Code != code {
			t.Errorf("%s: %d, want %d", path, w.Code, code)
		}
	}
}
