package activity

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func open(t *testing.T) (*Log, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "kept", "activity.sqlite")
	l, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	return l, path
}

func TestTheLogKeepsEachThingOnce(t *testing.T) {
	l, path := open(t)
	e := Entry{ID: ID(Scheduled, "chat", "4", "12"), Kind: Scheduled, At: 5, Title: " Morning post ", Text: "Two drafts wait.", Detail: "all of it", State: Failed, Chat: "chat", Message: "m", Seq: 12}
	for i, want := range []bool{true, false} {
		if added, err := l.Add(e); err != nil || added != want {
			t.Fatal(i, added, err)
		}
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatal(info, err)
	}
	got, err := l.Get(e.ID)
	if err != nil || got.Title != "Morning post" || got.Detail != "all of it" || got.State != Failed || got.Seq != 12 {
		t.Fatalf("%+v %v", got, err)
	}
	if list, err := l.Read(Newest, 5); err != nil || len(list) != 1 || list[0].Detail != "" {
		t.Fatalf("%+v %v", list, err)
	}
	if _, err := l.Get("change:none"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if ID(Site, "ab", "c") == ID(Site, "a", "bc") || strings.Contains(e.ID, "/") {
		t.Fatal("ids do not tell things apart")
	}
}

// kept is a source that keeps its own ids, as the approvals do.
func kept(entries ...Entry) Source {
	slices.SortFunc(entries, Newer)
	return Source{Kinds: []string{Approval}, Read: func(_ context.Context, before Cursor, limit int) ([]Entry, error) {
		var out []Entry
		for _, e := range entries {
			if own := strings.TrimPrefix(e.ID, Approval+":"); (e.At < before.At || e.At == before.At && own < before.Within(Approval)) && len(out) < limit {
				out = append(out, e)
			}
		}
		return out, nil
	}}
}

func TestPagesHaveEveryEntryOnceAndInOrder(t *testing.T) {
	l, _ := open(t)
	var approvals []Entry
	for i := range 7 {
		at := int64(100 + i/3) // Several at the same millisecond.
		for _, kind := range []string{Change, Site, Scheduled} {
			if _, err := l.Add(Entry{ID: fmt.Sprintf("%s:%d", kind, i), Kind: kind, At: at, Title: "x"}); err != nil {
				t.Fatal(err)
			}
		}
		approvals = append(approvals, Entry{ID: fmt.Sprintf("%s:e%d", Approval, i), Kind: Approval, At: at})
	}
	list := List{Sources: []Source{kept(approvals...), {Kinds: []string{Change, Site, Scheduled}, Read: func(_ context.Context, before Cursor, limit int) ([]Entry, error) { return l.Read(before, limit) }}}}
	server := list.Handler()
	var all []Entry
	next := ""
	for pages := 0; ; pages++ {
		w := httptest.NewRecorder()
		server.ServeHTTP(w, httptest.NewRequest("GET", Path+"?limit=2&before="+next, nil))
		var page Page
		if err := json.Unmarshal(w.Body.Bytes(), &page); w.Code != 200 || err != nil || pages > 20 {
			t.Fatal(w.Code, w.Body, err)
		}
		all = append(all, page.Entries...)
		if next = page.Next; next == "" {
			break
		}
	}
	ids := map[string]bool{}
	for _, e := range all {
		ids[e.ID] = true
	}
	if len(all) != 28 || len(ids) != 28 || !slices.IsSortedFunc(all, Newer) {
		t.Fatal(len(all), len(ids), all)
	}
}

func TestABrokenPartLeavesTheOthers(t *testing.T) {
	list := List{Sources: []Source{
		{Kinds: []string{Task}, Read: func(context.Context, Cursor, int) ([]Entry, error) { return nil, errors.New("starting") }},
		kept(Entry{ID: "approval:a", Kind: Approval, At: 1}),
	}}
	page := list.Read(t.Context(), Newest, 5)
	if len(page.Entries) != 1 || !slices.Equal(page.Missing, []string{Task}) || page.Next != "" {
		t.Fatalf("%+v", page)
	}
	for _, query := range []string{"?limit=0", "?limit=101", "?limit=x", "?before=yesterday"} {
		w := httptest.NewRecorder()
		list.Handler().ServeHTTP(w, httptest.NewRequest("GET", Path+query, nil))
		if w.Code != 400 {
			t.Error(query, w.Code)
		}
	}
	w := httptest.NewRecorder()
	list.Handler().ServeHTTP(w, httptest.NewRequest("GET", Path+"/task:gone", nil))
	if w.Code != 404 {
		t.Error(w.Code)
	}
}

func TestSentence(t *testing.T) {
	for text, want := range map[string]string{
		"The page is live. It has two parts.":      "The page is live.",
		"## Result\n\nAll 3.5 GB were moved. Good": "Result",
		"**All 3.5 GB** were moved. Good":          "All 3.5 GB were moved.",
		"```sh\nmake":                              "make",
		"E.g. this one works! Yes":                 "E.g. this one works!",
		"三个文件都已更新。没有别的。":                           "三个文件都已更新。",
		"":                       "",
		strings.Repeat("a", 300): strings.Repeat("a", 199) + "…",
	} {
		if got := Sentence(text); got != want {
			t.Errorf("%q: %q", text, got)
		}
	}
}
