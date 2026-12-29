package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/harness/clock"
	"kami/thirdparty/accounts"
)

func customer(id, name string) accounts.Item {
	value, _ := json.Marshal(name)
	return accounts.Item{ID: id, Version: "1", Title: name, Text: name, URL: "https://crm.test/" + id,
		Record: &accounts.Record{Collection: "parties", Value: map[string]json.RawMessage{"name": value}}}
}

// known lists the records after a mark as "id name", with a minus for those that are gone.
func kept(t *testing.T, s *Service, connection string, after int64) (string, int64) {
	t.Helper()
	list, err := s.Records(t.Context(), connection, "parties", after, 100)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, k := range list {
		name := k.Item + " " + k.Title
		if k.Gone {
			name = "-" + k.Item
		}
		if k.Changed <= after {
			t.Fatal("a mark that does not rise")
		}
		out, after = append(out, name), k.Changed
	}
	return strings.Join(out, ", "), after
}

// The items of a service with meaning, as its listings of all and of the changes tell them.
func TestRecordsFollowTheirService(t *testing.T) {
	f := newFixture(t)
	services := accounts.Catalog
	t.Cleanup(func() { accounts.Catalog = services })
	var all, changed []accounts.Item
	var asked []time.Time
	var broken error
	accounts.Catalog = append(slices.Clone(services), accounts.Service{ID: "crm", Name: "Some CRM", Category: "Business", Hosts: []string{"crm.test"},
		Fields: []accounts.Field{{ID: "token", Secret: true}},
		Sources: []accounts.Source{{ID: "people", Name: "People", Records: []string{"parties"}, Since: true, List: func(_ context.Context, c *accounts.Client, emit func(accounts.Item) error) error {
			asked = append(asked, c.Since)
			list := all
			if !c.Since.IsZero() {
				list = changed
			}
			for _, item := range list {
				if err := emit(item); err != nil {
					return err
				}
			}
			return broken
		}}}})
	if err := f.store.add(Connection{ID: "c", Service: "crm", Method: Token, Index: []string{"people"}}); err != nil {
		t.Fatal(err)
	}
	if err := f.credentials.Set(t.Context(), reference("c", "token"), "good"); err != nil {
		t.Fatal(err)
	}
	news := 0
	f.UseRecords(func(c Connection) { news++ })
	look := func() error { return f.syncDue(t.Context(), "c", map[string]time.Time{}, true) }
	see := func(what string, after int64, want string) int64 {
		t.Helper()
		if err := look(); err != nil {
			t.Fatal(what, err)
		}
		got, mark := kept(t, f.Service, "c", after)
		if got != want {
			t.Fatalf("%s: %q instead of %q", what, got, want)
		}
		return mark
	}

	all = []accounts.Item{customer("1", "Korn"), customer("2", "Berg"), customer("3", "Lund")}
	mark := see("the first time", 0, "1 Korn, 2 Berg, 3 Lund")
	// Only what changed is asked for, and what is not among it is still there.
	changed = []accounts.Item{customer("2", "Berg & Co")}
	mark = see("a change", mark, "2 Berg & Co")
	mark = see("no change", mark, "")
	if rows, err := f.store.indexed("c"); err != nil || len(rows) != 1 || rows[0].Items != 3 {
		t.Fatalf("the search lost the others: %+v %v", rows, err)
	}
	if news != 2 {
		t.Fatal("whoever copies the records heard of them", news, "times")
	}
	if !asked[0].IsZero() || asked[1].IsZero() || clock.Now().Sub(asked[1]) < changedOverlap {
		t.Fatal(asked)
	}
	// Once a day all of it, which shows what is gone.
	if err := f.store.exec("UPDATE syncs SET whole=? WHERE connection='c'", clock.Now().Add(-25*time.Hour).UnixNano()); err != nil {
		t.Fatal(err)
	}
	all = []accounts.Item{customer("1", "Korn"), customer("2", "Berg & Co")}
	mark = see("one is gone", mark, "-3")
	if last := asked[len(asked)-1]; !last.IsZero() {
		t.Fatal("not a whole listing", last)
	}
	// A listing that breaks off loses nothing.
	if err := f.store.exec("UPDATE syncs SET whole=0 WHERE connection='c'"); err != nil {
		t.Fatal(err)
	}
	all, broken = all[:1], errors.New("the line broke")
	if err := look(); err == nil {
		t.Fatal("the failure was not told")
	}
	if got, _ := kept(t, f.Service, "c", mark); got != "" {
		t.Fatal(got)
	}
	broken = nil
	mark = see("after it", mark, "-2")
	// It comes back, and a service that learns to say more is copied again.
	richer := customer("1", "Korn")
	richer.Record.Value["phone"] = json.RawMessage(`["1"]`)
	all = nil
	changed = []accounts.Item{customer("2", "Berg & Co"), richer}
	mark = see("one comes back and one says more", mark, "2 Berg & Co, 1 Korn")
	if recording, err := f.Recording(); err != nil || fmt.Sprint(recording) != "map[c:[parties]]" {
		t.Fatal(recording, err)
	}
	// Another account signs in at the same place: the records of the first are gone.
	if err := f.store.forget("c", nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := kept(t, f.Service, "c", mark); got != "-1, -2" && got != "-2, -1" {
		t.Fatal(got)
	}
	if err := f.store.remove("c"); err != nil {
		t.Fatal(err)
	}
	if got, _ := kept(t, f.Service, "c", 0); got != "" {
		t.Fatal(got)
	}
}
