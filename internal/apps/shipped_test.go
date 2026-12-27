package apps

import (
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestAShippedAppIsTheOwnersOwn(t *testing.T) {
	s, _ := testStore(t)
	version := func(text string) Shipped {
		return Shipped{Name: "posts", Title: "Posts", Page: "page", Files: fstest.MapFS{"kami.json": {Data: []byte(`{"name":"Posts"}`)}, "page/index.html": {Data: []byte("<h1>" + text + "</h1>")}}}
	}
	ship := func(text string) {
		t.Helper()
		if err := s.Ship(t.Context(), version(text)); err != nil {
			t.Fatal(err)
		}
	}
	one := func() App {
		t.Helper()
		list, err := s.List(t.Context())
		if err != nil || len(list) != 1 {
			t.Fatal(list, err)
		}
		return list[0]
	}
	page := func(app App) string {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(app.ProjectPath, "page", "index.html"))
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	ship("one")
	ship("one")
	first := one()
	if first.Market || !first.Published || first.Presentation == nil || first.Presentation.Name != "Posts" {
		t.Fatalf("%+v", first)
	}
	// A newer Kami brings a newer version, and the same App.
	ship("two")
	second := one()
	if second.ID != first.ID || second.Build == first.Build || page(second) != "<h1>two</h1>" {
		t.Fatalf("%+v", second)
	}
	// Unpublished work of the owner's is left alone, and so is a build of theirs.
	if err := os.WriteFile(filepath.Join(second.ProjectPath, "page", "index.html"), []byte("<h1>mine</h1>"), 0600); err != nil {
		t.Fatal(err)
	}
	ship("three")
	if now := one(); now.Build != second.Build || page(now) != "<h1>mine</h1>" {
		t.Fatalf("%+v %s", now, page(now))
	}
	if _, err := s.PublishFiles(t.Context(), second.ID, second.ProjectPath, "page"); err != nil {
		t.Fatal(err)
	}
	mine := one()
	ship("four")
	if now := one(); now.Build != mine.Build {
		t.Fatalf("%+v", now)
	}
	if err := s.Delete(t.Context(), mine.ID); err != nil {
		t.Fatal(err)
	}
	ship("five")
	if list, err := s.List(t.Context()); err != nil || len(list) != 0 {
		t.Fatal("a deleted App came back", list, err)
	}
}
