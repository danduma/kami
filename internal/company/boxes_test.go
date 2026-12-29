package company

import (
	"fmt"
	"strings"
	"testing"
)

func numbersOf(t *testing.T, answer map[string]any) map[string]string {
	t.Helper()
	found := map[string]string{}
	for _, box := range answer["boxes"].([]any) {
		for _, m := range box.(map[string]any)["measures"].([]any) {
			is := m.(map[string]any)
			if is["error"] != nil {
				t.Fatal(is)
			}
			found[fmt.Sprint(box.(map[string]any)["id"], ".", is["id"])] = fmt.Sprint(is["value"], " ", is["state"])
		}
	}
	return found
}

func TestAnAreaBringsItsBoxWithNumbers(t *testing.T) {
	s, d := open(t)
	on(s, "2027-01-20")
	save(t, d, "business", "main", `{"name":"Tinta Print","currency":"EUR"}`)
	for _, area := range Areas {
		run(t, d, "area.set", fmt.Sprintf(`{"id":%q}`, area.ID))
	}
	if got := rows(t, d, `SELECT name,"of" FROM boxes WHERE id IN ('company','money') ORDER BY id`); got != "[[Tinta Print <nil>] [Money company]]" {
		t.Fatal(got)
	}
	// Every query of Kami's own boxes works on an empty business, also those of the records.
	empty := run(t, d, "map", `{}`)
	if got := numbersOf(t, empty); got["invoices.late"] != "0 good" || got["invoices.days"] != "<nil> <nil>" || empty["stuck"] != nil {
		t.Fatal(got, empty["stuck"])
	}
	for name := range numbersOf(t, empty) {
		box, measure, _ := strings.Cut(name, ".")
		run(t, d, "map.records", fmt.Sprintf(`{"box":%q,"measure":%q}`, box, measure))
	}
	run(t, d, "paper.receive", `{"kind":"bill","partyName":"Mill","number":"1","issued":"2026-12-01","due":"2026-12-10","gross":5000}`)
	save(t, d, "deals", "menus", `{"title":"Menus","stage":"talking"}`)
	now := run(t, d, "map", `{}`)
	got := numbersOf(t, now)
	if got["money.bills"] != "1 warn" || got["customers.asleep"] != "1 warn" {
		t.Fatal(got)
	}
	if stuck := now["stuck"].(map[string]any); stuck["box"] != "money" || stuck["measure"] != "bills" { // A third of three, and a fifth of five.
		t.Fatal(stuck)
	}
	behind := run(t, d, "map.records", `{"box":"money","measure":"bills"}`)
	if got := fmt.Sprint(behind["records"]); !strings.Contains(got, "collection:papers") || !strings.Contains(got, "name:Mill 1") {
		t.Fatal(got)
	}
	// What the owner changed or deleted is not brought back over it.
	save(t, d, "boxes", "money", `{"name":"Finance"}`)
	run(t, d, "area.set", `{"id":"money"}`)
	if got := rows(t, d, "SELECT name FROM boxes WHERE id='money'"); got != "[[Finance]]" {
		t.Fatal(got)
	}
	run(t, d, "area.off", `{"id":"money"}`)
	if got := numbersOf(t, run(t, d, "map", `{}`)); got["money.bills"] != "" {
		t.Fatal("an area that is off has no numbers", got)
	}
}

func TestAMeasureIsTriedBeforeItIsKept(t *testing.T) {
	_, d := open(t)
	save(t, d, "business", "main", `{"name":"Café","currency":"EUR"}`)
	save(t, d, "boxes", "kitchen", `{"name":"Kitchen","guess":true}`)
	refused(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"a","name":"A","query":"SELECT nothing FROM items"}}`, "does not work")
	refused(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"a","name":"A","query":"SELECT 1,2"}}`, "one number")
	refused(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"a","name":"A","query":"DELETE FROM records"}}`, "does not work")
	if made := run(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"items","name":"Dishes","query":"SELECT count(*) FROM items","good":10,"bad":3}}`); made["value"] != 0.0 {
		t.Fatal(made)
	}
	if got := numbersOf(t, run(t, d, "map", `{}`)); got["kitchen.items"] != "0 bad" {
		t.Fatal(got)
	}
	// A limit alone changes, and the rest stays.
	run(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"items","good":0,"bad":-1}}`)
	if got := numbersOf(t, run(t, d, "map", `{}`)); got["kitchen.items"] != "0 good" {
		t.Fatal(got)
	}
	run(t, d, "box.measure", `{"box":"kitchen","measure":{"id":"items"},"remove":true}`)
	if got := numbersOf(t, run(t, d, "map", `{}`)); len(got) != 0 {
		t.Fatal(got)
	}
}
