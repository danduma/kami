package company

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"kami/internal/shared"
)

var owner = shared.Author{Kind: "owner"}

func open(t *testing.T) (*Service, *shared.Database) {
	t.Helper()
	t.Parallel()
	store := shared.New(t.TempDir())
	t.Cleanup(func() { store.Close() })
	s := New(store)
	if _, err := s.Open(t.Context()); !errors.Is(err, shared.ErrNotFound) || s.Exists() {
		t.Fatalf("a company without one: %v", err)
	}
	d, err := s.Make(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return s, d
}

var last atomic.Int64

func save(t *testing.T, d *shared.Database, collection, id, value string) string {
	t.Helper()
	saved, err := d.Write(t.Context(), owner, []shared.Mutation{{ChangeID: fmt.Sprint(last.Add(1)), Operation: "put", Collection: collection, ID: id, Value: json.RawMessage(value)}})
	if err != nil {
		t.Fatal(err)
	}
	if extra := string(saved[0].Record.Value); strings.Contains(extra, `"extra"`) {
		t.Fatalf("no field for something ordinary: %s", extra)
	}
	return saved[0].Record.ID
}

func run(t *testing.T, d *shared.Database, command, input string) map[string]any {
	t.Helper()
	raw, err := d.Run(t.Context(), owner, "", command, json.RawMessage(input))
	if err != nil {
		t.Fatalf("%s %s: %v", command, input, err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func refused(t *testing.T, d *shared.Database, command, input, why string) {
	t.Helper()
	if _, err := d.Run(t.Context(), owner, "", command, json.RawMessage(input)); err == nil || !strings.Contains(err.Error(), why) {
		t.Fatalf("%s %s: %v, want %q", command, input, err, why)
	}
}

func rows(t *testing.T, d *shared.Database, query string) string {
	t.Helper()
	found, err := d.Query(t.Context(), query)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprint(found.Rows)
}

// A print shop, a consultant, a café and an online shop. Each is described without `extra`.
func TestFourBusinessesFit(t *testing.T) {
	_, d := open(t)
	save(t, d, "business", "main", `{"name":"Tinta Print","country":"DE","currency":"EUR","paymentDays":14,"taxRate":19,"address":{"street":"Hafenweg 3","postcode":"20095","city":"Hamburg","country":"DE"}}`)
	save(t, d, "parties", "bakery", `{"name":"Bakery Korn","kind":"firm","roles":["customer"],"email":["office@korn.test"],"phone":["+49 40 1234567"],"taxId":"DE123456789","tags":["regular"]}`)
	save(t, d, "parties", "ann", `{"name":"Ann Berg","kind":"person","roles":["team"],"jobTitle":"Printer"}`)
	save(t, d, "items", "cards", `{"name":"Business cards, 250","kind":"product","price":{"amount":4900,"currency":"EUR"},"tax":19,"counted":true,"stock":12,"reorderAt":5}`)
	save(t, d, "deals", "menus", `{"title":"New menus","party":"bakery","stage":"talking","worth":{"amount":38000,"currency":"EUR"},"nextStep":"Send samples","nextOn":"2026-12-31"}`)
	// Consultant
	save(t, d, "work", "audit", `{"name":"Audit, day 1","kind":"hours","party":"bakery","person":"ann","starts":"2026-12-01T09:00:00Z","hours":7.5,"price":{"amount":9000,"currency":"EUR"}}`)
	// Café
	save(t, d, "commitments", "rent", `{"name":"Rent","kind":"rent","flow":"out","amount":{"amount":120000,"currency":"EUR"},"every":"month","next":"2027-01-01"}`)
	save(t, d, "work", "table", `{"name":"Table for 6","kind":"booking","party":"bakery","starts":"2026-12-31T19:00:00Z","where":"Window"}`)
	// Online shop
	save(t, d, "cases", "broken", `{"title":"Cup arrived broken","kind":"complaint","state":"new","party":"bakery","channel":"mail","receivedAt":"2026-12-29T10:00:00Z","due":"2026-12-31T10:00:00Z","messages":[{"at":"2026-12-29T10:00:00Z","from":"them","text":"It is in pieces."}]}`)
	save(t, d, "campaigns", "sale", `{"name":"January sale","state":"planned","channels":["posts","newsletter"],"starts":"2027-01-04","budget":{"amount":20000,"currency":"EUR"}}`)
	save(t, d, "boxes", "printing", `{"name":"Printing","what":"Turns files into paper","takes":[{"what":"orders","outside":"Customers"}],"gives":[{"what":"finished orders"}],"who":["Ann"],"every":"daily"}`)
	run(t, d, "box.measure", `{"box":"printing","measure":{"id":"late","name":"Late orders","query":"SELECT count(*) FROM work WHERE state='running'","unit":"orders","good":0,"bad":3}}`)
	if got := rows(t, d, "SELECT p.name, d.worth, d.worth_currency FROM deals d JOIN parties p ON p.id=d.party"); got != "[[Bakery Korn 38000 EUR]]" {
		t.Fatal(got)
	}
	if page, err := d.List(t.Context(), "parties", shared.ListOptions{Search: "korn.test"}); err != nil || page.Total != 1 {
		t.Fatal(page, err)
	}
}

func TestJoinedCustomersCanBeSplitAgain(t *testing.T) {
	_, d := open(t)
	save(t, d, "parties", "a", `{"name":"Korn GmbH","email":["office@korn.test"]}`)
	save(t, d, "parties", "b", `{"name":"Bakery Korn","email":["Office@Korn.test","ann@korn.test"],"phone":["040 1234567"]}`)
	save(t, d, "parties", "c", `{"name":"Someone else"}`)
	save(t, d, "deals", "menus", `{"title":"Menus","stage":"new","party":"b"}`)
	save(t, d, "touches", "call", `{"kind":"call","at":"2026-12-29T10:00:00Z","party":"b"}`)
	if found := run(t, d, "party.twins", `{}`)["twins"].([]any); len(found) != 1 || found[0].(map[string]any)["because"] != "the same mail" {
		t.Fatalf("%v", found)
	}
	before := rows(t, d, "SELECT id,value FROM parties ORDER BY id")
	if done := run(t, d, "party.join", `{"keep":"a","join":"b"}`); done["moved"] != 2.0 {
		t.Fatalf("%v", done)
	}
	if got := rows(t, d, "SELECT name,email,phone FROM parties WHERE id='a'"); got != `[[Korn GmbH ["office@korn.test","ann@korn.test"] ["040 1234567"]]]` {
		t.Fatal(got)
	}
	if got := rows(t, d, "SELECT party FROM deals UNION SELECT party FROM touches"); got != "[[a]]" {
		t.Fatal(got)
	}
	refused(t, d, "party.join", `{"keep":"c","join":"b"}`, "already joined")
	run(t, d, "party.split", `{"id":"b"}`)
	if after := rows(t, d, "SELECT id,value FROM parties ORDER BY id"); after != before {
		t.Fatalf("%s\n%s", before, after)
	}
	if got := rows(t, d, "SELECT party FROM deals UNION SELECT party FROM touches"); got != "[[b]]" {
		t.Fatal(got)
	}
}

func TestAnAreaHasOneHome(t *testing.T) {
	_, d := open(t)
	refused(t, d, "area.set", `{"id":"garden"}`, "there is no area")
	refused(t, d, "area.set", `{"id":"customers","home":"outside"}`, "connected account")
	run(t, d, "area.set", `{"id":"customers","home":"outside","connection":"hs1","connectionName":"HubSpot"}`)
	homes, err := Homes(t.Context(), d)
	if err != nil || homes["customers"].ConnectionName != "HubSpot" {
		t.Fatalf("%+v %v", homes, err)
	}
	run(t, d, "area.set", `{"id":"customers","home":"kami"}`)
	if homes, _ := Homes(t.Context(), d); homes["customers"].Connection != "" || homes["customers"].Home != "kami" {
		t.Fatalf("%+v", homes)
	}
	run(t, d, "area.off", `{"id":"customers"}`)
	if homes, _ := Homes(t.Context(), d); len(homes) != 0 {
		t.Fatalf("%+v", homes)
	}
}
