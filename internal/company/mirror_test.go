package company

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/internal/shared"
)

// program is another program with records, as its connected account keeps them.
type program struct {
	records []Outside
	mark    int64
}

func (p *program) read(_ context.Context, _, collection string, after int64, most int) ([]Outside, error) {
	var found []Outside
	for _, o := range p.records {
		if o.Collection == collection && o.Changed > after {
			found = append(found, o)
		}
	}
	slices.SortFunc(found, func(a, b Outside) int { return int(a.Changed - b.Changed) })
	return found[:min(len(found), most)], nil
}

func (p *program) has(collection, id, title, value string) {
	p.mark++
	o := Outside{ID: id, Collection: collection, Title: title, Link: "https://crm.test/" + id, Changed: time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC).UnixNano() + p.mark, Gone: value == ""}
	if value != "" {
		if err := json.Unmarshal([]byte(value), &o.Value); err != nil {
			panic(err)
		}
	}
	p.records = append(slices.DeleteFunc(p.records, func(is Outside) bool { return is.Collection == collection && is.ID == id }), o)
}

func outside(t *testing.T) (*Service, *shared.Database, *program, func()) {
	t.Helper()
	s, d := open(t)
	on(s, "2026-12-30")
	p := &program{}
	s.Read = p.read
	return s, d, p, func() {
		t.Helper()
		if _, err := s.Mirror(t.Context(), Program{Connection: "crm", Name: "Some CRM"}); err != nil {
			t.Fatal(err)
		}
	}
}

func value(t *testing.T, d *shared.Database, collection, id string) map[string]any {
	t.Helper()
	r, err := d.Get(t.Context(), collection, id)
	if err != nil {
		t.Fatalf("%s %s: %v", collection, id, err)
	}
	var v map[string]any
	if err := r.Read(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestCustomersOfAnotherProgram(t *testing.T) {
	s, d, p, mirror := outside(t)
	save(t, d, "parties", "korn", `{"name":"Bakery Korn","email":["office@korn.test"],"note":"Likes matt paper"}`)
	p.has("parties", "7", "Bakery Korn GmbH", `{"name":"Bakery Korn GmbH","email":["Office@korn.test"],"phone":["+49 40 1"],"lifecycle":"customer"}`)
	p.has("parties", "8", "nora@berg.test", `{"email":["nora@berg.test"],"birthday":"soon"}`)
	p.has("deals", "1", "Menus", `{"title":"Menus","party":"7","stage":"offer","worth":{"amount":120000,"currency":"EUR"}}`)
	mirror()
	if got := rows(t, d, "SELECT count(*) FROM deals"); got != "[[0]]" {
		t.Fatal("nobody chose this program, but it wrote", got)
	}
	run(t, d, "area.set", `{"id":"customers","home":"outside","connection":"crm","connectionName":"Some CRM"}`)
	mirror()
	korn := value(t, d, "parties", "korn")
	if korn["name"] != "Bakery Korn GmbH" || korn["note"] != "Likes matt paper" || korn["extra"].(map[string]any)["lifecycle"] != "customer" {
		t.Fatalf("the customer who was here is not the same one: %v", korn)
	}
	if got := rows(t, d, "SELECT name, json_extract(extra,'$.birthday') FROM parties WHERE id<>'korn'"); got != "[[nora@berg.test soon]]" {
		t.Fatal("a contact without a name has to stay one, with all it had:", got)
	}
	if got := rows(t, d, "SELECT title,party,worth FROM deals"); got != "[[Menus korn 120000]]" {
		t.Fatal(got)
	}
	// What came from there is changed there. The owner's own fields are free.
	for change, fine := range map[string]bool{`{"name":"Korn"}`: false, `{"note":"Pays late"}`: true, `{"from":null}`: false} {
		if _, err := d.Write(t.Context(), owner, []shared.Mutation{{ChangeID: change, Operation: "patch", Collection: "parties", ID: "korn", Value: json.RawMessage(change)}}); (err == nil) != fine {
			t.Fatalf("%s: %v", change, err)
		}
	}
	// Nothing new writes nothing.
	before := rows(t, d, "SELECT max(position) FROM records")
	mirror()
	if after := rows(t, d, "SELECT max(position) FROM records"); after != before {
		t.Fatal("a copy without news wrote something")
	}
	// Changes, what became empty, and what is gone.
	p.has("parties", "7", "Bakery Korn GmbH", `{"name":"Bakery Korn GmbH","email":["office@korn.test"]}`)
	p.has("deals", "1", "Menus", ``)
	mirror()
	if korn := value(t, d, "parties", "korn"); korn["phone"] != nil || korn["note"] != "Pays late" {
		t.Fatalf("%v", korn)
	}
	if got := rows(t, d, "SELECT count(*) FROM deals"); got != "[[0]]" {
		t.Fatal(got)
	}
	p.has("deals", "1", "Menus", `{"title":"Menus","party":"7","stage":"won"}`)
	mirror()
	if got := rows(t, d, "SELECT title,stage FROM deals"); got != "[[Menus won]]" {
		t.Fatal("a deal that came back:", got)
	}
	// Kami becomes the home. The records stay and are the owner's.
	run(t, d, "area.set", `{"id":"customers","home":"kami"}`)
	p.has("parties", "7", "Bakery Korn GmbH", `{"name":"Not any more"}`)
	mirror()
	if _, err := d.Write(t.Context(), owner, []shared.Mutation{{ChangeID: "own", Operation: "patch", Collection: "parties", ID: "korn", Value: json.RawMessage(`{"phone":["+49 40 2"]}`)}}); err != nil {
		t.Fatal(err)
	}
	if korn := value(t, d, "parties", "korn"); korn["name"] != "Bakery Korn GmbH" {
		t.Fatalf("%v", korn)
	}
	_ = s
}

func TestInvoicesOfAnotherProgram(t *testing.T) {
	_, d, p, mirror := outside(t)
	save(t, d, "parties", "korn", `{"name":"Bakery Korn","email":["office@korn.test"]}`)
	run(t, d, "area.set", `{"id":"customers"}`)
	run(t, d, "area.set", `{"id":"money"}`)
	run(t, d, "area.set", `{"id":"invoices","home":"outside","connection":"crm","connectionName":"Some CRM"}`)
	p.has("parties", "c1", "Bakery Korn", `{"name":"Bakery Korn","email":["office@korn.test"],"phone":["+49 40 1"]}`)
	p.has("parties", "c2", "Café Lund", `{"name":"Café Lund"}`)
	p.has("papers", "i1", "2026-1", `{"kind":"invoice","number":"2026-1","party":"c1","issued":"2026-12-01","due":"2026-12-15","gross":{"amount":11900,"currency":"EUR"},"tax":{"amount":1900,"currency":"EUR"},"net":{"amount":10000,"currency":"EUR"},"paid":{"amount":0,"currency":"EUR"}}`)
	p.has("papers", "i2", "2026-2", `{"kind":"invoice","number":"2026-2","party":"c2","issued":"2026-12-02","gross":{"amount":5000,"currency":"EUR"},"open":{"amount":2000,"currency":"EUR"}}`)
	p.has("papers", "i3", "2026-3", `{"kind":"invoice","number":"2026-3","party":"later","issued":"2026-12-03","gross":{"amount":700,"currency":"EUR"}}`)
	mirror()
	if got := rows(t, d, "SELECT number,partyName,state,open,paid FROM papers ORDER BY number"); got != "[[2026-1 Bakery Korn open 11900 0] [2026-2 Café Lund part 2000 3000] [2026-3 <nil> open 700 0]]" {
		t.Fatal(got)
	}
	// Customers live in Kami, so the owner's record is only completed and stays theirs.
	korn := value(t, d, "parties", "korn")
	if korn["from"] != nil || fmt.Sprint(korn["phone"]) != "[+49 40 1]" {
		t.Fatalf("%v", korn)
	}
	save(t, d, "parties", "korn", `{"name":"Korn & Sons"}`)
	p.has("parties", "c1", "Bakery Korn", `{"name":"Bakery Korn AG","email":["office@korn.test"]}`)
	// The customer of the third invoice comes now, and is somebody Kami knows.
	save(t, d, "parties", "lena", `{"name":"Lena Voss","email":["lena@voss.test"]}`)
	p.has("parties", "later", "Lena Voss", `{"name":"Lena Voss","email":["lena@voss.test"]}`)
	mirror()
	if got := rows(t, d, "SELECT p.name, a.number FROM papers a JOIN parties p ON p.id=a.party ORDER BY 2"); got != "[[Korn & Sons 2026-1] [Café Lund 2026-2] [Lena Voss 2026-3]]" {
		t.Fatal(got)
	}
	id := strings.Trim(rows(t, d, "SELECT id FROM papers WHERE number='2026-1'"), "[]")
	refused(t, d, "paper.cancel", `{"id":"`+id+`","reason":"x"}`, "lives in an outside system")
	// A bank line pays it before the other program knows, and nothing is counted twice after.
	save(t, d, "accounts", "bank", `{"name":"Bank","kind":"bank","currency":"EUR"}`)
	run(t, d, "movement.import", `{"account":"bank","lines":[{"day":"2026-12-10","amount":11900,"name":"Korn","text":"2026-1"}]}`)
	line := strings.Trim(rows(t, d, "SELECT id FROM movements"), "[]")
	if got := rows(t, d, "SELECT count(*) FROM movements WHERE matches IS NOT NULL"); got == "[[0]]" {
		run(t, d, "movement.match", `{"id":"`+line+`","matches":[{"paper":"`+id+`","amount":11900}]}`)
	}
	p.has("papers", "i1", "2026-1", `{"kind":"invoice","number":"2026-1","party":"c1","issued":"2026-12-01","gross":{"amount":11900,"currency":"EUR"},"paid":{"amount":11900,"currency":"EUR"},"paidOn":"2026-12-10"}`)
	mirror()
	paper := value(t, d, "papers", id)
	if payments := paper["payments"].([]any); len(payments) != 1 || paper["state"] != "paid" {
		t.Fatalf("%v", paper)
	}
	profit := run(t, d, "report", `{"name":"sales","from":"2026-12-01","to":"2026-12-31"}`)
	if !strings.Contains(fmt.Sprint(profit), "17600") {
		t.Fatalf("the sales of the other program are missing: %v", profit)
	}
}

func TestBankLinesOfAnotherProgram(t *testing.T) {
	s, d, p, mirror := outside(t)
	run(t, d, "area.set", `{"id":"money"}`)
	p.has("accounts", "a", "Business account", `{"name":"Business account","currency":"EUR","iban":"DE02 1203 0000 0000 2020 51","balance":{"amount":90000,"currency":"EUR"},"balanceOn":"2026-12-29"}`)
	p.has("movements", "t1", "Rent", `{"account":"a","day":"2026-12-01","amount":{"amount":-80000,"currency":"EUR"},"name":"Harbour Estates","text":"Rent December","category":"Rent for the shop"}`)
	p.has("movements", "t2", "Korn", `{"account":"a","day":"2026-12-20","amount":{"amount":11900,"currency":"EUR"},"name":"Bakery Korn"}`)
	mirror()
	if got := rows(t, d, "SELECT count(*) FROM movements"); got != "[[0]]" {
		t.Fatal("nobody asked for these lines:", got)
	}
	run(t, d, "area.feed", `{"connection":"crm","name":"Some CRM"}`)
	mirror()
	if got := rows(t, d, "SELECT balance,opening,openedOn FROM accounts"); got != "[[90000 158100 2026-12-01]]" {
		t.Fatal(got)
	}
	if got := rows(t, d, "SELECT c.name,m.state FROM movements m LEFT JOIN categories c ON c.id=m.category ORDER BY m.day"); got != "[[Rent for the shop clear] [<nil> question]]" {
		t.Fatal(got)
	}
	// The window of a bank moves on, and the same line comes in a file too.
	p.has("movements", "t1", "Rent", ``)
	mirror()
	account := strings.Trim(rows(t, d, "SELECT id FROM accounts"), "[]")
	if got := run(t, d, "movement.import", `{"account":"`+account+`","lines":[{"day":"2026-12-01","amount":-80000,"name":"Harbour Estates","text":"Rent December"}]}`); got["new"] != 0.0 {
		t.Fatalf("a line came twice: %v", got)
	}
	// A connected bank needs no choice.
	p.has("accounts", "b", "Savings", `{"name":"Savings","currency":"EUR"}`)
	other := &program{}
	other.has("accounts", "x", "Till", `{"name":"Card till","currency":"EUR"}`)
	s.Read = other.read
	if _, err := s.Mirror(t.Context(), Program{Connection: "bank", Name: "Bank", Bank: true}); err != nil {
		t.Fatal(err)
	}
	if got := rows(t, d, "SELECT name FROM accounts WHERE connection='bank'"); got != "[[Card till]]" {
		t.Fatal(got)
	}
}

func TestComparingTwoHomes(t *testing.T) {
	_, d, p, _ := outside(t)
	refused(t, d, "area.compare", `{"id":"customers","connection":"crm"}`, "gives no records")
	save(t, d, "parties", "korn", `{"name":"Bakery Korn","email":["office@korn.test"]}`)
	save(t, d, "parties", "ann", `{"name":"Ann Berg"}`)
	save(t, d, "deals", "cards", `{"title":"Cards","party":"ann","stage":"new","worth":{"amount":5000,"currency":"EUR"}}`)
	p.has("parties", "1", "Korn", `{"name":"Korn","email":["office@korn.test"]}`)
	p.has("parties", "2", "Lena Voss", `{"name":"Lena Voss"}`)
	p.has("deals", "3", "Menus", `{"title":"Menus","worth":{"amount":7000,"currency":"EUR"}}`)
	got, _ := json.Marshal(run(t, d, "area.compare", `{"id":"customers","connection":"crm"}`)["collections"])
	want := `[{"both":1,"collection":"parties","kami":{"records":2},"onlyKami":["Ann Berg"],"onlyOutside":["Lena Voss"],"outside":{"records":2}},{"both":0,"collection":"deals","kami":{"records":1,"sums":{"EUR":{"amount":5000,"currency":"EUR"}}},"onlyKami":["Cards"],"onlyOutside":["Menus"],"outside":{"records":1,"sums":{"EUR":{"amount":7000,"currency":"EUR"}}}}]`
	if string(got) != want {
		t.Fatalf("%s\nwant\n%s", got, want)
	}
}
