package company

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/shared"
)

// shop is an invented print shop with a bank account and the usual categories.
func shop(t *testing.T, today string) (*Service, *shared.Database) {
	t.Helper()
	s, d := open(t)
	on(s, today)
	save(t, d, "business", "main", `{"name":"Tinta Print","country":"DE","currency":"EUR","language":"de","paymentDays":14,"taxRate":19,"taxId":"DE136695976","email":"hello@tinta.test","phone":"+49 40 1234567","person":"Ann Berg","iban":"DE89370400440532013000","invoiceNumbers":"2026-0007","address":{"street":"Hafenweg 3","postcode":"20095","city":"Hamburg","country":"DE"},"minimumCash":{"amount":100000,"currency":"EUR"}}`)
	save(t, d, "parties", "korn", `{"name":"Bakery Korn","legalName":"Bäckerei Korn GmbH","email":["office@korn.test"],"address":{"street":"Marktplatz 1","postcode":"20097","city":"Hamburg","country":"DE"}}`)
	save(t, d, "parties", "mill", `{"name":"Paper Mill","roles":["supplier"],"iban":"DE75512108001245126199"}`)
	for id, value := range map[string]string{"sales": `{"name":"Sales","kind":"income","taxRate":19}`, "material": `{"name":"Material","kind":"cost","taxRate":19,"receipt":true}`, "rent": `{"name":"Rent","kind":"cost"}`, "wages": `{"name":"Wages","kind":"wages"}`,
		"transfer": `{"name":"Transfer","kind":"transfer"}`, "own": `{"name":"Own money","kind":"own"}`, "phone": `{"name":"Phone","kind":"cost","taxRate":19}`} {
		save(t, d, "categories", id, value)
	}
	save(t, d, "accounts", "bank", `{"name":"Bank","kind":"bank","currency":"EUR","iban":"DE89 3704 0044 0532 0130 00"}`)
	save(t, d, "accounts", "till", `{"name":"Till","kind":"cash","currency":"EUR"}`)
	return s, d
}

func on(s *Service, day string) {
	s.at = func() time.Time { at, _ := time.Parse(time.DateOnly, day); return at.Add(10 * time.Hour) }
}

func bring(t *testing.T, d *shared.Database, account string, balance string, lines ...string) map[string]any {
	t.Helper()
	input := fmt.Sprintf(`{"account":%q,"source":"test","lines":[%s]`, account, strings.Join(lines, ","))
	if balance != "" {
		input += `,"balance":` + balance
	}
	return run(t, d, "movement.import", input+"}")
}

func line(day string, amount int, name, text string) string {
	return fmt.Sprintf(`{"day":%q,"amount":%d,"name":%q,"text":%q}`, day, amount, name, text)
}

func draft(t *testing.T, d *shared.Database, party string, cents int) string {
	t.Helper()
	return run(t, d, "paper.save", fmt.Sprintf(`{"kind":"invoice","party":%q,"lines":[{"text":"Menus","quantity":2,"price":{"amount":%d,"currency":"EUR"}}]}`, party, cents))["id"].(string)
}

func issue(t *testing.T, d *shared.Database, id, day string) string {
	t.Helper()
	return run(t, d, "paper.issue", fmt.Sprintf(`{"id":%q,"date":%q}`, id, day))["number"].(string)
}

func TestAnInvoiceIsIssuedOnceAndStays(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	save(t, d, "items", "cards", `{"name":"Business cards","price":{"amount":4900,"currency":"EUR"},"unit":"box"}`)
	made := run(t, d, "paper.save", `{"kind":"invoice","party":"korn","lines":[{"item":"cards","quantity":2},{"text":"Flyers","quantity":500,"per":100,"price":{"amount":1990,"currency":"EUR"},"discount":10,"tax":7}]}`)
	id := made["id"].(string)
	if got := rows(t, d, "SELECT net,tax,gross,state,partyName FROM papers"); got != "[[18755 2489 21244 draft Bäckerei Korn GmbH]]" { // 98.00 + 89.55; 18.62 + 6.27
		t.Fatal(got)
	}
	if number := issue(t, d, id, ""); number != "2026-0007" {
		t.Fatal(number)
	}
	if again := run(t, d, "paper.issue", fmt.Sprintf(`{"id":%q}`, id)); again["number"] != "2026-0007" || again["already"] != true {
		t.Fatal(again)
	}
	if got := rows(t, d, "SELECT state,issued,due,open,value->>'$.seller.name',value->>'$.buyer.address.city' FROM papers"); got != "[[open 2026-12-30 2027-01-13 21244 Tinta Print Hamburg]]" {
		t.Fatal(got)
	}
	refused(t, d, "paper.save", fmt.Sprintf(`{"id":%q,"lines":[]}`, id), "stays as it is")
	refused(t, d, "paper.discard", fmt.Sprintf(`{"id":%q}`, id), "cancelled with paper.cancel")
	// A late change from a phone, and a deletion.
	for _, m := range []shared.Mutation{{ChangeID: "late", Operation: "patch", Collection: "papers", ID: id, Value: json.RawMessage(`{"intro":"Dear"}`)}, {ChangeID: "gone", Operation: "delete", Collection: "papers", ID: id}} {
		if _, err := d.Write(t.Context(), owner, []shared.Mutation{m}); err == nil {
			t.Fatalf("%s changed an issued invoice", m.ChangeID)
		}
	}
	// The customer moves. The invoice does not.
	save(t, d, "parties", "korn", `{"legalName":"Korn AG"}`)
	page := run(t, d, "paper.page", fmt.Sprintf(`{"id":%q}`, id))["html"].(string)
	if !strings.Contains(page, "Bäckerei Korn GmbH") || strings.Contains(page, "Korn AG") || !strings.Contains(page, "212,44") {
		t.Fatal(page)
	}
}

func TestNumbersHaveNoGaps(t *testing.T) {
	_, d := shop(t, "2027-01-02")
	var ids []string
	for range 12 {
		ids = append(ids, draft(t, d, "korn", 1000))
	}
	var all sync.WaitGroup
	for _, id := range ids[:8] {
		all.Go(func() {
			if _, err := d.Run(context.Background(), owner, "", "paper.issue", json.RawMessage(fmt.Sprintf(`{"id":%q,"date":"2026-12-31"}`, id))); err != nil {
				t.Error(err)
			}
		})
	}
	all.Wait()
	if got := rows(t, d, "SELECT min(number),max(number),count(DISTINCT number) FROM papers WHERE number IS NOT NULL"); got != "[[2026-0007 2026-0014 8]]" {
		t.Fatal(got)
	}
	// A new year counts from the start, and an invoice for the old one goes on there.
	if a, b, c := issue(t, d, ids[8], "2027-01-01"), issue(t, d, ids[9], "2026-12-31"), issue(t, d, ids[10], "2027-01-02"); a != "2027-0001" || b != "2026-0015" || c != "2027-0002" {
		t.Fatal(a, b, c)
	}
	save(t, d, "business", "main", `{"invoiceNumbers":"R-99"}`)
	if a, b := issue(t, d, ids[11], ""), issue(t, d, draft(t, d, "korn", 5), ""); a != "R-99" || b != "R-100" {
		t.Fatal(a, b)
	}
	refused(t, d, "paper.issue", fmt.Sprintf(`{"id":%q,"date":"2027-01-03"}`, draft(t, d, "korn", 5)), "still to come")
}

func TestACreditNoteTakesAnInvoiceBack(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	whole, part := draft(t, d, "korn", 5000), draft(t, d, "korn", 5000) // 119.00 each
	issue(t, d, whole, "")
	issue(t, d, part, "")
	made := run(t, d, "paper.cancel", fmt.Sprintf(`{"id":%q,"reason":"Not needed"}`, whole))
	if made["number"] != "C-2026-0001" || made["toPayBack"].(map[string]any)["amount"] != 0.0 {
		t.Fatal(made)
	}
	refused(t, d, "paper.cancel", fmt.Sprintf(`{"id":%q}`, whole), "cancelled already")
	// Of the other one a half comes back after it was paid.
	run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q}`, part))
	made = run(t, d, "paper.cancel", fmt.Sprintf(`{"id":%q,"lines":[{"text":"Menus","quantity":1,"price":{"amount":5000,"currency":"EUR"}}]}`, part))
	if made["toPayBack"].(map[string]any)["amount"] != 5950.0 {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT kind,state,gross,open FROM papers ORDER BY kind,number"); got != "[[credit done 11900 0] [credit open 5950 5950] [invoice cancelled 11900 0] [invoice paid 11900 -5950]]" {
		t.Fatal(got)
	}
	// Paying it back from the bank finishes it.
	bring(t, d, "bank", "", line("2026-12-30", -5950, "Baeckerei", "Gutschrift C-2026-0002"))
	if got := rows(t, d, "SELECT state,open FROM papers WHERE number='C-2026-0002'"); got != "[[paid 0]]" {
		t.Fatal(got)
	}
	refused(t, d, "paper.cancel", fmt.Sprintf(`{"id":%q,"lines":[{"text":"Menus","quantity":2,"price":{"amount":5000,"currency":"EUR"}}]}`, part), "more than is left")
}

func TestQuotesBecomeInvoices(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	quote := run(t, d, "paper.save", `{"kind":"quote","party":"korn","title":"New menus","lines":[{"text":"Menus","quantity":40,"price":{"amount":950,"currency":"EUR"}}]}`)["id"].(string)
	if number := issue(t, d, quote, ""); number != "Q-2026-0001" {
		t.Fatal(number)
	}
	made := run(t, d, "paper.turn", fmt.Sprintf(`{"id":%q}`, quote))
	if made["kind"] != "invoice" || made["state"] != "draft" || made["of"] != quote || made["title"] != "New menus" {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT state FROM papers WHERE kind='quote'"); got != "[[accepted]]" {
		t.Fatal(got)
	}
}

func TestTheSameStatementTwiceChangesNothing(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	december := []string{line("2026-12-01", 100000, "Korn", "a"), line("2026-12-02", -1000, "Coffee", "x"), line("2026-12-02", -1000, "Coffee", "x"), line("2026-12-03", -500, "Post", "")}
	made := bring(t, d, "bank", `{"on":"2026-12-03","amount":597500}`, december...)
	if made["new"] != 4.0 || made["balanceIsRight"] != true {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT opening,balance,balanceOn FROM accounts WHERE id='bank'"); got != "[[500000 597500 2026-12-03]]" {
		t.Fatal(got)
	}
	before := rows(t, d, "SELECT count(*),max(updated_at) FROM movements")
	if again := bring(t, d, "bank", `{"on":"2026-12-03","amount":597500}`, december...); again["new"] != 0.0 || again["known"] != 4.0 {
		t.Fatal(again)
	}
	if after := rows(t, d, "SELECT count(*),max(updated_at) FROM movements"); after != before {
		t.Fatal(before, after)
	}
	// The next file has the last days again, from another kind of file with ids, and a third coffee.
	made = bring(t, d, "bank", `{"on":"2026-12-04","amount":594500}`,
		`{"day":"2026-12-02","amount":-1000,"name":"COFFEE SHOP","bankId":"b1"}`, `{"day":"2026-12-02","amount":-1000,"name":"COFFEE SHOP","bankId":"b2"}`, `{"day":"2026-12-02","amount":-1000,"name":"COFFEE SHOP","bankId":"b3"}`,
		`{"day":"2026-12-03","amount":-500,"name":"Post","bankId":"b4"}`, `{"day":"2026-12-04","amount":-2000,"name":"Fuel","bankId":"b5"}`)
	if made["new"] != 2.0 || made["known"] != 3.0 || made["balanceIsRight"] != true {
		t.Fatal(made)
	}
	made = bring(t, d, "bank", `{"on":"2026-12-05","amount":594400}`)
	if made["balanceIsRight"] != false || made["difference"].(map[string]any)["amount"] != -100.0 {
		t.Fatal(made)
	}
	if _, err := d.Write(t.Context(), owner, []shared.Mutation{{ChangeID: "x", Operation: "delete", Collection: "movements", ID: strings.Trim(rows(t, d, "SELECT id FROM movements LIMIT 1"), "[]")}}); err == nil {
		t.Fatal("a bank line was deleted")
	}
}

func TestBankLinesFindWhatTheyPay(t *testing.T) {
	s, d := shop(t, "2026-12-30")
	one, two, three := draft(t, d, "korn", 5000), draft(t, d, "korn", 10000), draft(t, d, "korn", 20000) // 119, 238, 476
	for _, id := range []string{one, two, three} {
		issue(t, d, id, "2026-12-01")
	}
	bill := run(t, d, "paper.receive", `{"kind":"bill","party":"mill","number":"4711","issued":"2026-12-02","due":"2026-12-16","gross":59500,"tax":9500,"category":"material"}`)["id"].(string)
	if twice := run(t, d, "paper.receive", `{"kind":"bill","party":"mill","number":"4711","gross":59500}`); twice["id"] != bill || twice["already"] != true {
		t.Fatal(twice)
	}
	save(t, d, "commitments", "rent", `{"name":"Rent","kind":"rent","flow":"out","amount":{"amount":120000,"currency":"EUR"},"every":"month","next":"2026-12-31","category":"rent"}`)
	save(t, d, "accounts", "bank2", `{"name":"Savings","kind":"bank","currency":"EUR","iban":"DE02120300000000202051"}`)
	bring(t, d, "bank2", "", line("2026-12-11", 50000, "Tinta Print", "Savings"))
	made := bring(t, d, "bank", "",
		line("2026-12-10", 35700, "KORN", "Rechnungen 20260007 u. RE 2026/0008"),
		line("2026-12-10", 30000, "Korn", "2026-0009 first part"),
		line("2026-12-10", -59500, "PAPER MILL GMBH", "thanks"),
		line("2026-12-11", -50000, "Tinta Print", "to DE02 1203 0000 0000 2020 51"),
		line("2026-12-29", -120000, "House owner", "Rent January"),
		line("2026-12-12", -4000, "Mobile One", "Contract 77"))
	if made["clear"] != 4.0 || made["questions"] != 2.0 {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT number,state,open,paidOn FROM papers ORDER BY number"); got != "[[2026-0007 paid 0 2026-12-10] [2026-0008 paid 0 2026-12-10] [2026-0009 open 47600 <nil>] [4711 paid 0 2026-12-10]]" {
		t.Fatal(got)
	}
	if got := rows(t, d, "SELECT next,monthDay FROM commitments"); got != "[[2027-01-31 31]]" {
		t.Fatal(got)
	}
	var id, question string
	page, _ := d.List(t.Context(), "movements", shared.ListOptions{Where: map[string]any{"amount": 30000}})
	id = page.Records[0].ID
	var m Movement
	if err := page.Records[0].Read(&m); err != nil {
		t.Fatal(err)
	}
	if question = m.Question; !strings.Contains(question, "2026-0009") || m.Suggestion.Matches[0].Amount.Amount != 30000 {
		t.Fatalf("%+v", m)
	}
	run(t, d, "movement.match", fmt.Sprintf(`{"id":%q,"matches":[{"paper":%q,"amount":30000}]}`, id, three))
	if got := rows(t, d, "SELECT state,open,paid FROM papers WHERE number='2026-0009'"); got != "[[part 17600 30000]]" {
		t.Fatal(got)
	}
	run(t, d, "movement.unmatch", fmt.Sprintf(`{"id":%q}`, id))
	if got := rows(t, d, "SELECT state,open,paid FROM papers WHERE number='2026-0009'"); got != "[[open 47600 <nil>]]" {
		t.Fatal(got)
	}
	// One answer makes a rule, and it is used from then on. A very large one is asked about.
	page, _ = d.List(t.Context(), "movements", shared.ListOptions{Where: map[string]any{"amount": -4000}})
	run(t, d, "movement.answer", fmt.Sprintf(`{"id":%q,"category":"phone"}`, page.Records[0].ID))
	on(s, "2027-02-20")
	made = bring(t, d, "bank", "", line("2027-01-12", -4100, "Mobile  one", "Contract 77"), line("2027-02-12", -41000, "Mobile One", "Contract 77"))
	if made["clear"] != 1.0 || made["questions"] != 1.0 {
		t.Fatal(made)
	}
	if got := rows(t, d, `SELECT state,"by",question,value->>'$.suggestion.category' FROM movements WHERE amount IN (-4100,-41000) ORDER BY amount DESC`); got != "[[clear rule <nil> <nil>] [question <nil> This is much more than usual. Is it right? phone]]" {
		t.Fatal(got)
	}
	// Changing one's mind names the earlier lines.
	page, _ = d.List(t.Context(), "movements", shared.ListOptions{Where: map[string]any{"amount": -41000}})
	changed := run(t, d, "movement.answer", fmt.Sprintf(`{"id":%q,"category":"material"}`, page.Records[0].ID))
	if others := changed["others"].([]any); len(others) != 2 {
		t.Fatal(changed)
	}
	if got := rows(t, d, "SELECT count(*),max(category) FROM rules"); got != "[[1 material]]" {
		t.Fatal(got)
	}
}

func TestAForeignInvoicePaidInEuros(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	id := run(t, d, "paper.save", `{"kind":"invoice","partyName":"Reef Inc","currency":"USD","lines":[{"text":"Design","price":{"amount":100000,"currency":"USD"},"taxKind":"none"}]}`)["id"].(string)
	issue(t, d, id, "")
	bring(t, d, "bank", "", line("2026-12-30", 91000, "Reef", "whatever"))
	page, _ := d.List(t.Context(), "movements", shared.ListOptions{})
	run(t, d, "movement.match", fmt.Sprintf(`{"id":%q,"matches":[{"paper":%q}]}`, page.Records[0].ID, id))
	if got := rows(t, d, "SELECT m.state,m.rate,p.state,p.open FROM movements m, papers p"); got != "[[clear 0.91 paid 0]]" {
		t.Fatal(got)
	}
	profit := run(t, d, "report", `{"name":"profit"}`)["currencies"].(map[string]any)
	if len(profit) != 1 || profit["EUR"].(map[string]any)["income"].(map[string]any)["amount"] != 91000.0 {
		t.Fatal(profit)
	}
}

// A year of invented lines equals the bank in every month, and the reports equal the sums that
// are made here in another way.
func TestAYearOfBooks(t *testing.T) {
	s, d := shop(t, "2027-01-05")
	save(t, d, "commitments", "rent", `{"name":"Rent","kind":"rent","flow":"out","amount":{"amount":80000,"currency":"EUR"},"every":"month","next":"2026-01-03","category":"rent"}`)
	run(t, d, "movement.import", `{"account":"bank","lines":[],"balance":{"on":"2025-12-31","amount":1000000}}`)
	bank, income, costs, tax := 1000000, 0, 0, 0
	for n := 1; n <= 12; n++ {
		month := fmt.Sprintf("2026-%02d", n)
		cents := 100000 + n*1111
		id := draft(t, d, "korn", cents)
		number := issue(t, d, id, month+"-05")
		net := 2 * cents
		vat := (net*19 + 50) / 100
		bank += net + vat - 80000 - 11900 - 3000
		income, costs, tax = income+net, costs+80000+10000, tax+vat
		made := bring(t, d, "bank", fmt.Sprintf(`{"on":"%s-28","amount":%d}`, month, bank),
			line(month+"-03", -80000, "House", "Rent "+month), line(month+"-20", net+vat, "Korn", "Invoice "+number), line(month+"-21", -11900, "Paper Mill", "Paper"), line(month+"-22", -3000, "Ann Owner", "Private"))
		if made["balanceIsRight"] != true || made["new"] != 4.0 {
			t.Fatal(month, made)
		}
		if n == 1 {
			for amount, category := range map[int]string{-11900: "material", -3000: "own"} {
				page, _ := d.List(t.Context(), "movements", shared.ListOptions{Where: map[string]any{"amount": amount}})
				run(t, d, "movement.answer", fmt.Sprintf(`{"id":%q,"category":%q,"noReceipt":true}`, page.Records[0].ID, category))
			}
		} else if made["questions"] != 0.0 {
			t.Fatal(month, made)
		}
	}
	profit := run(t, d, "report", `{"name":"profit","from":"2026-01-01","to":"2026-12-31"}`)["currencies"].(map[string]any)["EUR"].(map[string]any)
	amount := func(v any) int { return int(v.(map[string]any)["amount"].(float64)) }
	if amount(profit["income"]) != income || amount(profit["costs"]) != costs || amount(profit["profit"]) != income-costs || len(profit["months"].([]any)) != 12 {
		t.Fatal(profit, income, costs)
	}
	if beside := profit["beside"].([]any)[0].(map[string]any); amount(beside["net"]) != -36000 {
		t.Fatal(beside)
	}
	rate := run(t, d, "report", `{"name":"tax","from":"2026-01-01","to":"2026-12-31"}`)["rates"].([]any)[0].(map[string]any)
	if amount(rate["collected"]) != tax || amount(rate["paid"]) != 12*1900 || amount(rate["left"]) != tax-12*1900 {
		t.Fatal(rate, tax)
	}
	// Closing: February on lacks receipts.
	stops := run(t, d, "period.close", `{"month":"2026-01"}`)
	if stops["closed"] != true {
		t.Fatal(stops)
	}
	if stops = run(t, d, "period.close", `{"month":"2026-02"}`); stops["closed"] != false || !strings.Contains(fmt.Sprint(stops["stops"]), "1 receipt is missing") {
		t.Fatal(stops)
	}
	if title, _, err := d.Ask(t.Context(), "period.close", json.RawMessage(`{"month":"2026-02"}`)); title != "" || err != nil {
		t.Fatal(title, err)
	}
	if title, _, _ := d.Ask(t.Context(), "period.close", json.RawMessage(`{"month":"2026-02","reason":"Lost"}`)); title != "Close 2026-02?" {
		t.Fatal(title)
	}
	run(t, d, "period.close", `{"month":"2026-02","reason":"Lost"}`)
	refused(t, d, "movement.add", `{"account":"till","day":"2026-02-03","amount":-500}`, "closed month")
	refused(t, d, "paper.issue", fmt.Sprintf(`{"id":%q,"date":"2026-01-31"}`, draft(t, d, "korn", 5)), "closed month")
	if late := bring(t, d, "bank", "", line("2026-02-03", -777, "Late", "")); late["inClosedMonths"] != 1.0 || late["new"] != 0.0 {
		t.Fatal(late)
	}
	run(t, d, "period.open", `{"month":"2026-02"}`)
	run(t, d, "movement.add", `{"account":"till","day":"2026-02-03","amount":-500,"category":"material"}`)
	refused(t, d, "movement.add", `{"account":"till","day":"2026-01-03","amount":-500}`, "closed month")

	// The folder for the accountant.
	s.Print = func(_ context.Context, html string) ([]byte, error) { return []byte("%PDF " + html[:20]), nil }
	made := run(t, d, "period.folder", `{"month":"2026-03"}`)
	content, _, err := d.ReadFile(t.Context(), made["file"].(map[string]any)["file"].(string))
	if err != nil {
		t.Fatal(err)
	}
	pack, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		t.Fatal(err)
	}
	inside := map[string]string{}
	for _, f := range pack.File {
		r, _ := f.Open()
		text, _ := io.ReadAll(r)
		inside[f.Name] = string(text)
	}
	lines := inside["Bank lines.csv"]
	if strings.Count(lines, "\r\n") != 5 || !strings.Contains(lines, ";-119,00;EUR;") || !strings.Contains(inside["Summary.txt"], "Rent: -800.00 EUR") || inside["Invoices/2026-03-05 Bäckerei Korn GmbH 2026-0009.pdf"] == "" {
		t.Fatalf("%q %v", inside, made)
	}
}

func TestTheFilesOfAnInvoiceAreMadeOnce(t *testing.T) {
	s, d := shop(t, "2026-12-30")
	id := draft(t, d, "korn", 1000)
	refused(t, d, "paper.files", fmt.Sprintf(`{"id":%q}`, id), "issue it first")
	issue(t, d, id, "")
	printed := 0
	s.Print = func(context.Context, string) ([]byte, error) { printed++; return []byte("%PDF"), nil }
	one, two := run(t, d, "paper.files", fmt.Sprintf(`{"id":%q}`, id)), run(t, d, "paper.files", fmt.Sprintf(`{"id":%q}`, id))
	if printed != 1 || fmt.Sprint(one) != fmt.Sprint(two) || one["file"].(map[string]any)["name"] != "2026-0007 Tinta Print.pdf" || one["einvoice"] == nil {
		t.Fatal(printed, one, two)
	}
}

// The numbers here are added up by hand.
func TestTheForecast(t *testing.T) {
	s, d := shop(t, "2026-12-28")
	bring(t, d, "bank", `{"on":"2026-12-28","amount":300000}`, line("2026-12-28", 100, "Interest", ""))
	// Korn paid the last three 5, 6 and 20 days after the due date: 6 is the middle.
	for i, days := range []int{5, 6, 20} {
		id := draft(t, d, "korn", 1000)
		issue(t, d, id, fmt.Sprintf("2026-10-0%d", i+1))
		due, _ := time.Parse(time.DateOnly, fmt.Sprintf("2026-10-%02d", i+15))
		run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q,"on":%q}`, id, due.AddDate(0, 0, days).Format(time.DateOnly)))
	}
	open := draft(t, d, "korn", 50000) // 1,190.00, due on 1 January, so expected on the 7th.
	issue(t, d, open, "2026-12-18")
	run(t, d, "paper.receive", `{"kind":"bill","partyName":"Paper Mill","number":"9","issued":"2026-12-10","due":"2026-12-20","gross":50000}`)
	save(t, d, "commitments", "rent", `{"name":"Rent","kind":"rent","flow":"out","amount":{"amount":120000,"currency":"EUR"},"every":"month","next":"2027-01-01","category":"rent"}`)
	save(t, d, "commitments", "dollars", `{"name":"Server","kind":"subscription","flow":"out","amount":{"amount":2000,"currency":"USD"},"every":"month","next":"2027-01-01"}`)
	made := run(t, d, "forecast", `{"weeks":6}`)
	var ends []float64
	for _, w := range made["weeks"].([]any) {
		ends = append(ends, w.(map[string]any)["end"].(float64))
	}
	// 3000 − 500 − 1200; + 1190; …; − 1200 on 1 February, in the sixth week.
	if want := []float64{130000, 249000, 249000, 249000, 249000, 129000}; !slices.Equal(ends, want) {
		t.Fatal(ends)
	}
	if made["lowest"] != 5.0 || made["below"] != nil || fmt.Sprint(made["left"]) != "[Server: 20.00 USD]" {
		t.Fatal(made)
	}
	made = run(t, d, "forecast", fmt.Sprintf(`{"weeks":6,"changes":[{"name":"New colleague","flow":"out","amount":90000,"on":"2027-01-10","every":"month"},{"paper":%q,"on":"2027-01-30"}]}`, open))
	ends = nil
	for _, w := range made["weeks"].([]any) {
		ends = append(ends, w.(map[string]any)["changed"].(float64))
	}
	if want := []float64{130000, 40000, 40000, 40000, 159000, 39000}; !slices.Equal(ends, want) || made["belowChanged"] != "2027-01-04" || made["below"] != nil {
		t.Fatal(ends, made["belowChanged"])
	}
	_ = s
}

func TestARepeatingInvoice(t *testing.T) {
	if got := (Commitment{Every: "month", MonthDay: 31}).step("2027-02-28"); got != "2027-03-31" {
		t.Fatal(got) // The last day of the month stays the last one.
	}
	if got := (Commitment{Every: "quarter", MonthDay: 31}).step("2027-01-15"); got != "2027-04-15" {
		t.Fatal(got) // The owner moved it.
	}
	_, d := shop(t, "2026-12-31")
	first := draft(t, d, "korn", 5000)
	save(t, d, "commitments", "care", `{"name":"Website care","kind":"invoice","flow":"in","amount":{"amount":11900,"currency":"EUR"},"every":"month","next":"2026-12-31","until":"2027-02-28","template":"`+first+`"}`)
	for _, next := range []string{"2027-01-31", "2027-02-28"} {
		run(t, d, "paper.repeat", `{"commitment":"care"}`)
		if got := rows(t, d, "SELECT next FROM commitments"); got != "[["+next+"]]" {
			t.Fatal(got)
		}
	}
	run(t, d, "paper.repeat", `{"commitment":"care"}`)
	refused(t, d, "paper.repeat", `{"commitment":"care"}`, "has ended")
	if got := rows(t, d, "SELECT count(*),count(DISTINCT delivered),min(state) FROM papers WHERE commitment='care'"); got != "[[3 3 draft]]" {
		t.Fatal(got)
	}
}
