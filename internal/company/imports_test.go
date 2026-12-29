package company

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"kami/internal/company/invoice"
	"kami/internal/shared"
)

func keep(t *testing.T, d *shared.Database, name, content string) string {
	t.Helper()
	file, err := d.SaveFile(t.Context(), name, "text/plain", strings.NewReader(content))
	if err != nil {
		t.Fatal(err)
	}
	return file.File
}

func TestAStatementFromAFile(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	mt := ":20:X\n:25:37040044/0532013000\n:60F:C261229EUR100,00\n:61:261230C5,00NMSC\n:86:Ann\n:62F:C261230EUR105,00\n-"
	made := run(t, d, "movement.file", fmt.Sprintf(`{"file":%q}`, keep(t, d, "a.sta", mt)))["statements"].([]any)[0].(map[string]any)
	if made["account"] != "bank" || made["new"] != 1.0 || made["balanceIsRight"] != true || made["madeAccount"] != false {
		t.Fatal(made)
	}
	// Another account is added by itself.
	other := strings.Replace(strings.Replace(mt, "0532013000", "777777777", 1), "Ann", "Bo", 1)
	made = run(t, d, "movement.file", fmt.Sprintf(`{"file":%q}`, keep(t, d, "b.sta", other)))["statements"].([]any)[0].(map[string]any)
	if made["madeAccount"] != true || made["name"] != "37040044 7777" {
		t.Fatal(made)
	}
	refused(t, d, "movement.file", fmt.Sprintf(`{"file":%q,"account":"bank"}`, keep(t, d, "c.sta", strings.Replace(mt, "0532013000", "888888888", 1))), "another one")
	// A table is asked about once.
	table := "Datum;Text;Betrag\n30.12.2026;Stamps;-1,50\n"
	file := keep(t, d, "till.csv", table)
	ask := run(t, d, "movement.file", fmt.Sprintf(`{"file":%q,"account":"till"}`, file))
	if ask["needs"] != "columns" || len(ask["lines"].([]any)) != 1 {
		t.Fatal(ask)
	}
	columns, _ := json.Marshal(ask["columns"])
	made = run(t, d, "movement.file", fmt.Sprintf(`{"file":%q,"account":"till","columns":%s}`, file, columns))["statements"].([]any)[0].(map[string]any)
	if made["new"] != 1.0 {
		t.Fatal(made)
	}
	made = run(t, d, "movement.file", fmt.Sprintf(`{"file":%q,"account":"till"}`, keep(t, d, "till2.csv", table+"31.12.2026;Tea;-3,00\n")))["statements"].([]any)[0].(map[string]any)
	if made["new"] != 1.0 || made["known"] != 1.0 {
		t.Fatal(made)
	}
	refused(t, d, "movement.file", fmt.Sprintf(`{"file":%q}`, keep(t, d, "x.txt", "Hello")), "no bank statement")
}

func TestContactsFromAFile(t *testing.T) {
	_, d := shop(t, "2026-12-30")
	card := keep(t, d, "all.vcf", "BEGIN:VCARD\nFN:Ann Berg\nORG:Bakery Korn\nTEL:040 1234567\nEMAIL:ann@korn.test\nEND:VCARD\nBEGIN:VCARD\nFN:Ann Berg\nEMAIL:ann.berg@other.test\nEND:VCARD\nBEGIN:VCARD\nFN:A. Berg\nEMAIL:ANN@korn.test\nTEL:+49 40 1234567\nURL:korn.test\nEND:VCARD\n")
	made := run(t, d, "party.file", fmt.Sprintf(`{"file":%q,"roles":["customer"]}`, card))
	if made["new"] != 2.0 || made["completed"] != 1.0 {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT name,firm,phone,website FROM parties WHERE email LIKE '%ann@korn%'"); got != `[[Ann Berg korn ["040 1234567"] korn.test]]` {
		t.Fatal(got)
	}
	if made = run(t, d, "party.file", fmt.Sprintf(`{"file":%q,"roles":["customer"]}`, card)); made["known"] != 3.0 {
		t.Fatal(made)
	}
	table := keep(t, d, "all.csv", "Kunde;E-Mail;Ort\nCafé Blau;hello@blau.test;Kiel\n")
	ask := run(t, d, "party.file", fmt.Sprintf(`{"file":%q}`, table))
	if ask["needs"] != "columns" || fmt.Sprint(ask["columns"]) != "map[city:Ort email:E-Mail name:Kunde]" {
		t.Fatal(ask)
	}
}

func TestAnEInvoiceBecomesABill(t *testing.T) {
	s, d := shop(t, "2026-12-30")
	id := draft(t, d, "korn", 5000)
	issue(t, d, id, "")
	var document invoice.Document
	if err := d.Update(t.Context(), owner, func(tx *shared.Tx) error {
		p, err := paper(t.Context(), tx, id)
		if err == nil {
			document, err = s.document(t.Context(), tx, p)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	send := func(number, iban string) string {
		document.Number, document.Seller.Name, document.Seller.TaxID, document.Bank.IBAN = number, "Paper Mill GmbH", "DE111111125", iban
		xml, err := invoice.Electronic(document)
		if err != nil {
			t.Fatal(err)
		}
		return keep(t, d, number+".xml", string(xml.Data))
	}
	first := send("PM-1", "DE75512108001245126199")
	made := run(t, d, "paper.file", fmt.Sprintf(`{"file":%q}`, first))
	if made["warning"] != nil {
		t.Fatal(made)
	}
	if got := rows(t, d, "SELECT kind,party,number,gross,tax,state FROM papers WHERE kind='bill'"); got != "[[bill mill PM-1 11900 1900 open]]" {
		t.Fatal(got)
	}
	if again := run(t, d, "paper.file", fmt.Sprintf(`{"file":%q}`, first)); again["bill"].(map[string]any)["already"] != true {
		t.Fatal(again)
	}
	if made = run(t, d, "paper.file", fmt.Sprintf(`{"file":%q}`, send("PM-2", "DE02120300000000202051"))); !strings.Contains(fmt.Sprint(made["warning"]), "Look before you pay") {
		t.Fatal(made)
	}
	if made = run(t, d, "paper.file", fmt.Sprintf(`{"file":%q}`, keep(t, d, "photo.jpg", "\xff\xd8"))); made["needs"] != "reading" {
		t.Fatal(made)
	}
}

func TestMoneyStartsWithCategories(t *testing.T) {
	s, d := open(t)
	on(s, "2026-12-30")
	save(t, d, "business", "main", `{"name":"Tinta Print","country":"PT","currency":"EUR","language":"pt-PT","taxRate":23}`)
	run(t, d, "area.set", `{"id":"money"}`)
	if got := rows(t, d, "SELECT name,kind,taxRate FROM categories WHERE id IN ('sales','rent') ORDER BY id"); got != "[[Aluguel cost <nil>] [Vendas income 23]]" {
		t.Fatal(got)
	}
	if rules := run(t, d, "country", `{}`); rules["counts"] != false || rules["country"] != "PT" {
		t.Fatal(rules)
	}
	if rules := run(t, d, "country", `{"country":"ZZ"}`); rules["counts"] != true || rules["known"] != false {
		t.Fatal(rules)
	}
	all, err := usualCategories()
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range all {
		if len(c.Name) != 9 {
			t.Fatal(c)
		}
	}
}
