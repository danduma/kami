package company

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"strings"
	"testing"

	"kami/internal/shared"
)

func readBooks(t *testing.T, d *shared.Database, name, from, to string) Books {
	t.Helper()
	raw, err := d.Run(t.Context(), owner, "", "books", json.RawMessage(fmt.Sprintf(`{"name":%q,"from":%q,"to":%q}`, name, from, to)))
	if err != nil {
		t.Fatal(name, err)
	}
	var b Books
	if err := json.Unmarshal(raw, &b); err != nil {
		t.Fatal(err)
	}
	return b
}

// addsUp checks the ledger against the books that it is made of.
func addsUp(t *testing.T, s *Service, d *shared.Database, year, today string) {
	t.Helper()
	trial, sum, bank := readBooks(t, d, "trial", year, today), int64(0), int64(0)
	for _, a := range trial.Accounts {
		sum += a.After
		if strings.HasPrefix(a.ID, "bank-") {
			bank += a.After
		}
		if a.Before+a.Debit-a.Credit != a.After {
			t.Errorf("%s: %+v", today, a)
		}
	}
	if sum != 0 || len(trial.Lacking) > 0 {
		t.Fatalf("%s: together %d, lacking %v", today, sum, trial.Lacking)
	}
	var standing map[string]int64
	var owed struct {
		FromCustomers, ToPay []Owed
	}
	for name, into := range map[string]any{"balances": &struct{ Together *map[string]int64 }{&standing}, "open": &owed} {
		raw, err := d.Run(t.Context(), owner, "", "report", json.RawMessage(fmt.Sprintf(`{"name":%q}`, name)))
		if err == nil {
			err = json.Unmarshal(raw, into)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if bank != standing["EUR"] {
		t.Fatalf("%s: the accounts have %d, the ledger %d", today, standing["EUR"], bank)
	}
	// Open papers one by one.
	want, got := map[string]int64{}, map[string]int64{}
	for _, o := range owed.FromCustomers {
		want[o.ID] += o.Open.Amount
	}
	for _, o := range owed.ToPay {
		if o.Kind != "credit" {
			want[o.ID] += o.Open.Amount
		}
	}
	items := readBooks(t, d, "items", "", today)
	for _, one := range append(items.FromCustomers, items.ToPay...) {
		if one.Amount > 0 {
			got[one.Paper] += one.Amount
		}
	}
	if fmt.Sprint(want) != fmt.Sprint(got) {
		t.Fatalf("%s: open are %v, in the ledger %v", today, want, got)
	}
	// What was earned, by the date on the paper, is the same as in the report.
	result := readBooks(t, d, "result", year, today)
	raw, err := d.Run(t.Context(), owner, "", "report", json.RawMessage(fmt.Sprintf(`{"name":"profit","by":"paper","from":%q,"to":%q}`, year, today)))
	if err != nil {
		t.Fatal(err)
	}
	var profit Profit
	if err := json.Unmarshal(raw, &profit); err != nil {
		t.Fatal(err)
	}
	if is := profit.Currencies["EUR"]; is.Profit.Amount != result.Sum.Profit || is.Income.Amount != result.Sum.Income {
		t.Fatalf("%s: the report has %v of %v, the ledger %+v", today, is.Profit, is.Income, *result.Sum)
	}
	balance := readBooks(t, d, "balance", "", today)
	if balance.All.Has-balance.All.Owes != balance.All.Owns {
		t.Fatalf("%s: %+v", today, *balance.All)
	}
}

func TestAYearInTheLedgerAddsUp(t *testing.T) {
	s, d := shop(t, "2026-01-31")
	save(t, d, "accounts", "bank", `{"opening":{"amount":2000000,"currency":"EUR"},"openedOn":"2026-01-01"}`)
	save(t, d, "business", "main", `{"yearStarts":1}`)
	started := run(t, d, "ledger.start", `{}`)
	if got := rows(t, d, "SELECT chart FROM business"); got != "[[skr03]]" || started["entries"] != 1.0 {
		t.Fatal(got, started)
	}
	chance := rand.New(rand.NewPCG(7, 7))
	var invoices, bills []string
	frozen := ""
	for month := 1; month <= 12; month++ {
		last := fmt.Sprintf("2026-%02d-%d", month, []int{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}[month-1])
		on(s, last)
		day := func() string { return fmt.Sprintf("2026-%02d-%02d", month, 1+chance.IntN(28)) }
		for range 6 {
			id := run(t, d, "paper.save", fmt.Sprintf(`{"kind":"invoice","party":"korn","lines":[{"text":"Menus","quantity":3,"price":{"amount":%d,"currency":"EUR"}},{"text":"Books","quantity":1,"tax":7,"price":{"amount":%d,"currency":"EUR"}}]}`, 1000+chance.IntN(90000), 333+chance.IntN(5000)))["id"].(string)
			issue(t, d, id, last)
			invoices = append(invoices, id)
		}
		for n := range 3 {
			gross := 1000 + chance.IntN(40000)
			made := run(t, d, "paper.receive", fmt.Sprintf(`{"kind":"bill","party":"mill","number":"M-%d-%d","issued":%q,"gross":%d,"tax":%d,"category":"material"}`, month, n, day(), gross, gross*19/119))
			bills = append(bills, made["id"].(string))
		}
		bring(t, d, "bank", "", line(day(), -120000, "Landlord", "Rent"), line(day(), -300001, "Ann Berg", "Wages"), line(day(), -4999, "Telco", "Phone"), line(day(), 7777, "Walk-in", "Cards"), line(day(), -50000, "Owner", "For me"), line(day(), -1234, "Unknown", "??"))
		for name, category := range map[string]string{"Landlord": "rent", "Ann Berg": "wages", "Telco": "phone", "Walk-in": "sales", "Owner": "own"} {
			id := strings.Trim(rows(t, d, fmt.Sprintf("SELECT id FROM movements WHERE name=%q AND month='2026-%02d'", name, month)), "[]")
			run(t, d, "movement.answer", fmt.Sprintf(`{"ids":[%q],"category":%q}`, id, category))
		}
		// Some pay at once, some in two parts, some later or never.
		for i, all := range [][]string{invoices, bills} {
			var left []string
			for _, id := range all {
				switch chance.IntN(5) {
				case 0, 1:
					run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q,"on":%q,"account":"bank"}`, id, last))
				case 2:
					run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q,"on":%q,"amount":%d}`, id, last, 101+chance.IntN(500)))
					left = append(left, id)
				default:
					left = append(left, id)
				}
			}
			if i == 0 {
				if invoices = left; month == 5 { // One is taken back.
					run(t, d, "paper.cancel", fmt.Sprintf(`{"id":%q}`, left[0]))
					invoices = left[1:]
				}
			} else {
				bills = left
			}
		}
		addsUp(t, s, d, "2026-01-01", last)
		if month == 6 {
			on(s, "2026-07-01")
			run(t, d, "period.close", `{"month":"2026-06","reason":"Test"}`)
			frozen = rows(t, d, "SELECT id,day,value->>'$.lines' FROM entries WHERE month<='2026-06' ORDER BY id")
			if len(frozen) < 1000 {
				t.Fatal(frozen)
			}
		}
	}
	// Somebody sorts a bill of April differently in December. April stays, December corrects.
	before := readBooks(t, d, "result", "2026-04-01", "2026-04-30").Sum
	id := strings.Trim(rows(t, d, "SELECT id FROM papers WHERE kind='bill' AND issued LIKE '2026-04%' LIMIT 1"), "[]")
	save(t, d, "papers", id, `{"category":"rent"}`)
	run(t, d, "ledger.make", `{}`)
	run(t, d, "ledger.make", `{}`)
	if now := rows(t, d, "SELECT id,day,value->>'$.lines' FROM entries WHERE month<='2026-06' ORDER BY id"); now != frozen {
		a, b := strings.Split(frozen, "] ["), strings.Split(now, "] [")
		for i := range min(len(a), len(b)) {
			if a[i] != b[i] {
				t.Log(len(a), len(b), a[i], "NOW", b[i])
				break
			}
		}
		t.Fatal("a closed month changed")
	}
	if after := readBooks(t, d, "result", "2026-04-01", "2026-04-30").Sum; *after != *before {
		t.Fatal(before, after)
	}
	if got := rows(t, d, "SELECT count(*),min(day) FROM entries WHERE id LIKE '%~%'"); got != "[[1 2026-07-01]]" {
		t.Fatal(got)
	}
	addsUp(t, s, d, "2026-01-01", "2026-12-31")
	// It goes back once the month is open again.
	run(t, d, "period.open", `{"month":"2026-01","reason":"Sorted wrongly"}`)
	run(t, d, "ledger.make", `{}`)
	if got := rows(t, d, "SELECT count(*) FROM entries WHERE id LIKE '%~%'"); got != "[[0]]" {
		t.Fatal(got)
	}
	addsUp(t, s, d, "2026-01-01", "2026-12-31")
	// The next year begins without income and costs, and with what is there.
	on(s, "2027-01-01")
	if got := readBooks(t, d, "balance", "", "2027-01-01"); got.All.Has-got.All.Owes != got.All.Owns || got.Owns[len(got.Owns)-1].Amount != 0 {
		t.Fatalf("%+v", got.Owns)
	}

	made := run(t, d, "ledger.export", `{"from":"2026-01-01","to":"2026-12-31","pairs":true,"columns":[["amount","Betrag"],["account","Soll"],["contra","Haben"],["day","Datum"]],"days":"02.01.2006"}`)
	content, _, err := d.ReadFile(t.Context(), made["file"].(map[string]any)["file"].(string))
	if err != nil {
		t.Fatal(err)
	}
	pack, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range pack.File {
		if file.Name != "Journal.csv" {
			continue
		}
		r, _ := file.Open()
		raw, _ := io.ReadAll(r)
		table := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(raw, []byte("\ufeff"))))
		table.Comma = ';'
		all, err := table.ReadAll()
		if err != nil || strings.Join(all[0], " ") != "Betrag Soll Haben Datum" || len(all)-1 != int(made["rows"].(float64)) {
			t.Fatal(err, all[0], len(all), made)
		}
		if first := strings.Join(all[1], " "); first != "20000,00 1200 9000 01.01.2026" {
			t.Fatal(first)
		}
	}
}

func TestTheLedgerKeepsOtherCurrencies(t *testing.T) {
	s, d := shop(t, "2026-03-31")
	run(t, d, "ledger.start", `{"chart":"general"}`)
	paid, open := draft(t, d, "korn", 0), draft(t, d, "korn", 0)
	for _, id := range []string{paid, open} {
		run(t, d, "paper.save", fmt.Sprintf(`{"id":%q,"currency":"USD","lines":[{"text":"Menus","quantity":1,"taxKind":"export","price":{"amount":10000,"currency":"USD"}}]}`, id))
		issue(t, d, id, "2026-03-01")
	}
	if got := readBooks(t, d, "trial", "", ""); len(got.Lacking) != 2 || got.Lacking[0].Needs == "" {
		t.Fatalf("%+v", got.Lacking)
	}
	for _, id := range []string{paid, open} {
		run(t, d, "ledger.rate", fmt.Sprintf(`{"paper":%q,"rate":0.9}`, id))
	}
	bring(t, d, "bank", "", line("2026-03-20", 9300, "Korn", "USD"))
	id := strings.Trim(rows(t, d, "SELECT id FROM movements"), "[]")
	run(t, d, "movement.match", fmt.Sprintf(`{"id":%q,"matches":[{"paper":%q}]}`, id, paid))
	got := readBooks(t, d, "result", "2026-01-01", "2026-03-31")
	if len(got.Lacking) != 0 || got.Sum.Income != 18300 || len(got.Income) != 2 { // Twice 90.00, and 3.00 from the rate.
		t.Fatalf("%+v %+v", got.Income, got.Lacking)
	}
	if items := readBooks(t, d, "items", "", ""); len(items.FromCustomers) != 1 || items.FromCustomers[0].Amount != 9000 {
		t.Fatalf("%+v", items.FromCustomers)
	}
	_ = s
}

func TestEntriesByHand(t *testing.T) {
	s, d := shop(t, "2026-03-31")
	refused(t, d, "books", `{"name":"trial"}`, "keeps a cash book")
	run(t, d, "ledger.start", `{"chart":"general"}`)
	bring(t, d, "bank", "", line("2026-03-02", -119000, "Shop", "Printer"))
	run(t, d, "movement.answer", fmt.Sprintf(`{"ids":[%q],"category":"material"}`, strings.Trim(rows(t, d, "SELECT id FROM movements"), "[]")))
	run(t, d, "ledger.account", `{"number":"1510","name":"Machines","type":"asset"}`)
	refused(t, d, "ledger.account", `{"number":"1510","name":"Cars","type":"asset"}`, "already")
	refused(t, d, "ledger.add", `{"day":"2026-03-31","text":"Printer","lines":[{"account":"1510","amount":100000},{"account":"5100","amount":-99999}]}`, "the same")
	id := run(t, d, "ledger.add", `{"day":"2026-03-31","text":"Printer","lines":[{"account":"1510","amount":100000},{"account":"5100","amount":-100000}]}`)["id"]
	if got := readBooks(t, d, "result", "2026-01-01", "2026-03-31"); got.Sum.Profit != 0 {
		t.Fatalf("%+v", got)
	}
	if got := readBooks(t, d, "balance", "", "2026-03-31"); len(got.Has) != 2 || got.All.Has-got.All.Owes != got.All.Owns { // the machine, and the tax that comes back
		t.Fatalf("%+v", got)
	}
	run(t, d, "ledger.make", `{}`)
	refused(t, d, "ledger.remove", fmt.Sprintf(`{"id":%q}`, strings.Trim(rows(t, d, "SELECT id FROM entries WHERE source<>'hand' LIMIT 1"), "[]")), "comes from the books")
	on(s, "2026-04-02")
	run(t, d, "period.close", `{"month":"2026-03","reason":"Test"}`)
	refused(t, d, "ledger.remove", fmt.Sprintf(`{"id":%q}`, id), "closed month")
	run(t, d, "period.open", `{"month":"2026-03"}`)
	run(t, d, "ledger.remove", fmt.Sprintf(`{"id":%q}`, id))
	if got := readBooks(t, d, "result", "2026-01-01", "2026-03-31"); got.Sum.Profit != -100000 {
		t.Fatalf("%+v", got.Sum)
	}
}
