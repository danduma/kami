package documents

import (
	"context"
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

type connected struct{ asked []string }

func (c *connected) Places() ([]Location, error) {
	return []Location{{ID: "drive", Name: "Google Drive"}, {ID: "one", Name: "OneDrive"}}, nil
}
func (c *connected) Files(_ context.Context, places []string, limit int) (out []Document, err error) {
	c.asked = places
	for _, place := range places {
		for i := range min(limit, 150) {
			out = append(out, Document{ID: place + strconv.Itoa(i), Name: place, Location: place, URL: "https://example.com", UpdatedAt: int64(10_000 - i)})
		}
	}
	return out, nil
}

func TestConnectedFilesStandAmongTheDocuments(t *testing.T) {
	folder := t.TempDir()
	s, err := Open(filepath.Join(t.TempDir(), "documents.json"))
	if err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(folder, "own.md"), "own", 1)
	if err := s.Add(Delivery{Chat: "chat", Folder: folder, At: 20_000, Files: files("own.md")}); err != nil {
		t.Fatal(err)
	}
	accounts, placed := &connected{}, 0
	handler := Handler{Store: s, Connected: accounts, Place: func(*Document) { placed++ }}
	for _, tc := range []struct {
		query, first, asked string
		rows, next          int
	}{
		{"", "own.md", "", 1, 0},
		{"?in=all", "own.md", "drive one", 100, 100},
		{"?in=drive", "drive", "drive", 100, 100},
		{"?in=drive&offset=100", "drive", "drive", 50, 0},
		{"?in=removed", "", "", 0, 0},
	} {
		accounts.asked = nil
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, Path+tc.query, nil))
		var page struct {
			Documents  []Document
			Locations  []Location
			NextOffset int
		}
		if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil || len(page.Documents) != tc.rows || page.NextOffset != tc.next || len(page.Locations) != 2 {
			t.Fatalf("%q: %v, %d rows, next %d", tc.query, err, len(page.Documents), page.NextOffset)
		}
		if tc.rows > 0 && page.Documents[0].Name != tc.first || strings.Join(accounts.asked, " ") != tc.asked {
			t.Errorf("%q: first %+v, asked %v", tc.query, page.Documents[0], accounts.asked)
		}
	}
	if placed != 2 { // Only the file that a chat made has a chat.
		t.Errorf("looked for %d chats, want 2", placed)
	}
}

// The owner writes in a document while an agent can change it too. Neither loses anything.
func TestTheOwnerWritesInADocument(t *testing.T) {
	folder := t.TempDir()
	s, err := Open(filepath.Join(t.TempDir(), "documents.json"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(folder, "plan.md")
	write(t, path, "# Plan\n", 1)
	if err := os.Chmod(path, 0640); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(folder, "table.xlsx"), "PK", 1)
	write(t, filepath.Join(folder, "old.md"), "caf\xe9", 1)
	if err := s.Add(Delivery{Folder: folder, Files: files("plan.md", "table.xlsx", "old.md")}); err != nil {
		t.Fatal(err)
	}
	type answer struct {
		Version string
		Text    *string
		Error   string
	}
	call := func(method, id, query, body string, code int) (out answer) {
		t.Helper()
		w := httptest.NewRecorder()
		Handler{Store: s}.ServeHTTP(w, httptest.NewRequest(method, Path+"/"+id+"/text"+query, strings.NewReader(body)))
		if w.Code != code {
			t.Fatalf("%s %s: %d %s, want %d", method, id, w.Code, w.Body, code)
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	put := func(version, text string) string {
		data, _ := json.Marshal(map[string]string{"version": version, "text": text})
		return string(data)
	}
	id := ID(path)
	first := call("GET", id, "", "", 200)
	if first.Text == nil || *first.Text != "# Plan\n" {
		t.Fatalf("%+v", first)
	}
	if same := call("GET", id, "?known="+first.Version, "", 200); same.Text != nil {
		t.Fatal("sent a text that the client has")
	}
	second := call("PUT", id, "", put(first.Version, "# My plan\n"), 200)
	if again := call("PUT", id, "", put(first.Version, "# My plan\n"), 200); again.Version != second.Version {
		t.Fatal("the same text twice is no conflict")
	}
	if err := os.WriteFile(path, []byte("# Kami's plan\n"), 0640); err != nil {
		t.Fatal(err)
	}
	if refused := call("PUT", id, "", put(second.Version, "# Mine\n"), 409); refused.Error != "document_changed" {
		t.Fatalf("%+v", refused)
	}
	data, err := os.ReadFile(path)
	info, _ := os.Stat(path)
	if err != nil || string(data) != "# Kami's plan\n" || info.Mode().Perm() != 0640 {
		t.Fatalf("%q %v %v", data, info.Mode(), err)
	}
	if left, _ := os.ReadDir(folder); len(left) != 3 {
		t.Fatalf("left files behind: %v", left)
	}
	call("GET", ID(filepath.Join(folder, "table.xlsx")), "", "", 422)
	call("GET", ID(filepath.Join(folder, "old.md")), "", "", 422)
	call("PUT", ID(filepath.Join(folder, "table.xlsx")), "", put("", "x"), 422)
	call("GET", "unknown", "", "", 404)
	call("PUT", id, "", "{", 400)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	call("PUT", id, "", put(second.Version, "x"), 404)
}
