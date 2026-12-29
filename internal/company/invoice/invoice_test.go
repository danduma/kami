package invoice

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func example() Document {
	return Document{Kind: "invoice", Number: "2026-0007", Issued: "2026-11-02", Due: "2026-11-16", Delivered: "2026-10-30", Currency: "EUR", Language: "de",
		Seller: Party{Name: "Tinta Druck GmbH", Person: "Ann Beispiel", Street: "Hafenweg 3", Postcode: "20457", City: "Hamburg", Country: "DE", TaxID: "DE111111125", Email: "hallo@tinta.example", Phone: "+49 40 5550100"},
		Buyer:  Party{Name: "Café Morgen", Street: "Ringstraße 8", Postcode: "50667", City: "Köln", Country: "DE", Email: "post@morgen.example"},
		Lines:  []Line{{Text: "Poster A2", Quantity: 120, Unit: "Stück", Price: 345, Tax: 19}, {Text: "Entwurf", Quantity: 2.5, Unit: "Stunden", Price: 8500, Discount: 10, Tax: 19}, {Text: "Buch", Quantity: 3, Price: 1299, Tax: 7, TaxKind: "reduced"}},
		Bank:   Bank{Holder: "Tinta Druck GmbH", IBAN: "DE02120300000000202051", BIC: "BYLADEM1001", Name: "Musterbank"}}
}

// The sums were worked out by hand.
func TestAPaperIsAddedUp(t *testing.T) {
	got, err := Calculate(example())
	want := Totals{Lines: []int64{41400, 19125, 3897}, Net: 64422, Tax: 11500 + 273, Gross: 76195,
		Taxes: []Tax{{19, "standard", 60525, 11500}, {7, "standard", 3897, 273}}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("%+v %v", got, err)
	}
	off := example()
	off.Discount = 5
	// 5% of 605.25 is 30.26, of 38.97 is 1.95.
	got, err = Calculate(off)
	if err != nil || got.Off != 3026+195 || got.Net != 64422-3221 || got.Tax != 10925+259 || got.Gross != 61201+11184 {
		t.Fatalf("%+v %v", got, err)
	}
}

func TestPapersWithoutTaxAndInOtherCurrencies(t *testing.T) {
	for name, test := range map[string]struct {
		lines    []Line
		currency string
		net, tax int64
	}{
		"small business":    {[]Line{{Text: "Advice", Quantity: 1, Price: 10000, TaxKind: "none"}}, "EUR", 10000, 0},
		"reverse charge":    {[]Line{{Text: "Advice", Quantity: 1, Price: 10000, Tax: 21, TaxKind: "reverse-charge"}}, "EUR", 10000, 0},
		"yen":               {[]Line{{Text: "Tea", Quantity: 3, Price: 333, Tax: 10}}, "JPY", 999, 100},
		"dinar":             {[]Line{{Text: "Tea", Quantity: 1, Price: 1234, Tax: 5}}, "KWD", 1234, 62},
		"sales tax":         {[]Line{{Text: "Print", Quantity: 1, Price: 10000, Tax: 8.875}}, "USD", 10000, 888},
		"a third of a unit": {[]Line{{Text: "Cloth", Quantity: 0.333, Price: 1000, Tax: 20}}, "GBP", 333, 67},
		"per hundred":       {[]Line{{Text: "Flyer", Quantity: 250, Price: 125, Per: 100, Tax: 19}}, "EUR", 313, 59},
		"zero":              {[]Line{{Text: "Bread", Quantity: 1, Price: 250}}, "GBP", 250, 0},
	} {
		got, err := Calculate(Document{Kind: "invoice", Currency: test.currency, Lines: test.lines})
		if err != nil || got.Net != test.net || got.Tax != test.tax || got.Gross != test.net+test.tax {
			t.Errorf("%s: %+v %v", name, got, err)
		}
	}
	for name, bad := range map[string]Document{
		"currency": {Currency: "XYZ", Lines: []Line{{Text: "a", Quantity: 1}}},
		"tax":      {Currency: "EUR", Lines: []Line{{Text: "a", Quantity: 1, Tax: 190}}},
	} {
		if _, err := Calculate(bad); err == nil {
			t.Error("accepted a wrong", name)
		}
	}
}

func TestElectronicInvoices(t *testing.T) {
	free := example()
	free.Seller.TaxID, free.Seller.LocalTaxID, free.Note = "", "22/815/08150", "Kein Ausweis von Umsatzsteuer nach § 19 UStG"
	for i := range free.Lines {
		free.Lines[i].Tax, free.Lines[i].TaxKind = 0, "exempt"
	}
	credit := example()
	credit.Kind, credit.Number, credit.Of = "credit", "G-2026-0001", &Reference{"2026-0007", "2026-11-02"}
	discount := example()
	discount.Discount = 5
	abroad := example()
	abroad.Buyer.Country, abroad.Buyer.City, abroad.Buyer.TaxID = "PT", "Porto", "PT545259045"
	abroad.Buyer.Postcode = "4000-001"
	for i := range abroad.Lines {
		abroad.Lines[i].Tax, abroad.Lines[i].TaxKind = 0, "intra-community"
	}
	french := example()
	french.Seller.Country, french.Seller.City, french.Seller.TaxID = "FR", "Lyon", "FR44732829320"
	for name, d := range map[string]Document{"plain": example(), "small business": free, "credit": credit, "discount": discount, "abroad": abroad, "french": french} {
		t.Run(name, func(t *testing.T) {
			made, err := Electronic(d)
			if err != nil {
				t.Fatal(err)
			}
			sums, err := Calculate(d)
			if err != nil {
				t.Fatal(err)
			}
			text := string(made.Data)
			for _, part := range []string{fmt.Sprintf("%.2f</cbc:TaxInclusiveAmount>", float64(sums.Gross)/100), fmt.Sprintf("%.2f</cbc:TaxExclusiveAmount>", float64(sums.Net)/100), d.Buyer.Name, "Poster A2"} {
				if !strings.Contains(text, part) {
					t.Errorf("%s is missing in\n%s", part, text)
				}
			}
			if folder := os.Getenv("KAMI_EINVOICES"); folder != "" { // For the public validator.
				if err := os.WriteFile(filepath.Join(folder, strings.ReplaceAll(name, " ", "-")+".xml"), made.Data, 0o600); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
	bare := example()
	bare.Buyer.City, bare.Seller.Phone = "", ""
	if _, err := Electronic(bare); err == nil || err.Error() != "the e-invoice still needs the customer's town, your phone number" {
		t.Fatal(err)
	}
	bare.Seller.Country = "US"
	if _, err := Electronic(bare); err != ErrNoFormat {
		t.Fatal(err)
	}
}

func TestThePrintedPage(t *testing.T) {
	d := example()
	d.Seller.CompanyNumber, d.Seller.Court, d.Seller.Website, d.Seller.Colour = "HRB 12345", "Amtsgericht Hamburg", "tinta.example", "#0a6e5c"
	d.Intro, d.Footer = "Vielen Dank für Ihren Auftrag.", "Zahlbar ohne Abzug."
	d.Lines[0].Text += "\n170 g, matt <b>"
	d.Paid = 20000
	english := example()
	english.Kind, english.Language, english.Seller.Country, english.Currency, english.Bank = "quote", "en-US", "US", "USD", Bank{}
	english.Lines = english.Lines[1:2]
	for name, d := range map[string]Document{"german": d, "english": english} {
		text, err := Page(d)
		if err != nil {
			t.Fatal(err)
		}
		if name == "german" {
			for _, part := range []string{"Rechnung <span>2026-0007</span>", "02.11.2026", "761,95 €", "561,95 €", "Zu zahlen", "7 %", "DE02 1203 0000 0000 2020 51", "matt &lt;b&gt;", "<svg", "HRB 12345"} {
				if !strings.Contains(text, part) {
					t.Errorf("%s: no %q", name, part)
				}
			}
		} else if !strings.Contains(text, "$191.25") || !strings.Contains(text, "Valid until") || strings.Contains(text, "<svg") {
			t.Error(text)
		}
		if folder := os.Getenv("KAMI_EINVOICES"); folder != "" { // To look at.
			_ = os.WriteFile(filepath.Join(folder, name+".html"), []byte(text), 0o600)
		}
	}
	for want, got := range map[string]string{"−1.234.567,80 €": Money(-123456780, "EUR", "de"), "¥1,000": Money(1000, "JPY", "ja"), "5 CHF": Money(500, "CHF", "xx")} {
		if got != want && want != "5 CHF" || want == "5 CHF" && got != "5.00 CHF" {
			t.Errorf("%q, not %q", got, want)
		}
	}
}
