package connectors

import (
	"testing"
	"time"

	"kami/thirdparty/accounts"
)

func TestFilesOfConnectedAccounts(t *testing.T) {
	f := newFixture(t)
	for id, c := range map[string]Connection{
		"google":    {Service: "google", Index: []string{"mail", "files"}},
		"microsoft": {Service: "microsoft", Index: []string{"files"}},
		"mail-only": {Service: "google", Index: []string{"mail"}},
	} {
		c.ID, c.Method, c.Access = id, App, ReadOnly
		if err := f.store.add(c); err != nil {
			t.Fatal(err)
		}
	}
	put := func(connection, source, name string, day int) {
		t.Helper()
		if err := f.store.put(connection, source, accounts.Item{ID: name, Title: name, URL: "https://example.com/" + name, At: time.Date(2026, 12, day, 0, 0, 0, 0, time.UTC)}, 1); err != nil {
			t.Fatal(err)
		}
	}
	put("google", "files", "old", 1)
	put("microsoft", "files", "middle", 2)
	put("google", "files", "new", 3)
	put("google", "mail", "a mail", 4)
	names := func(limit int, connections ...string) (out string) {
		t.Helper()
		files, err := f.Files(t.Context(), connections, limit)
		if err != nil {
			t.Fatal(err)
		}
		for _, file := range files {
			out += file.Name + " "
		}
		return out
	}
	if got := names(10, "google", "microsoft"); got != "new middle old " {
		t.Errorf("both: %q", got)
	}
	if got := names(1, "google"); got != "new " {
		t.Errorf("limited: %q", got)
	}
	if got := names(10); got != "" {
		t.Errorf("no connections: %q", got)
	}
	if err := f.store.complete("microsoft", "files", 1, time.Now(), false, "too many requests"); err != nil {
		t.Fatal(err)
	}
	places, err := f.FilePlaces()
	if err != nil || len(places) != 2 {
		t.Fatalf("%v, %+v", err, places)
	}
	for _, place := range places {
		if want := map[string]string{"google": "Google Drive", "microsoft": "OneDrive"}[place.Connection]; place.Name != want || place.Error == "" {
			t.Errorf("%+v, want %s with its problem", place, want)
		}
	}
}
