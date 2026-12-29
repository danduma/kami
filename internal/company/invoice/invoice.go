// Package invoice adds up papers and writes them as a page and as an e-invoice. GOBL does the
// tax and the European formats, so what is printed and what is sent as data are the same sums.
package invoice

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/invopop/gobl/bill"
	"github.com/invopop/gobl/cal"
	"github.com/invopop/gobl/cbc"
	"github.com/invopop/gobl/currency"
	"github.com/invopop/gobl/num"
	"github.com/invopop/gobl/org"
	"github.com/invopop/gobl/tax"
)

// Document is a paper with everything that stands on it. Amounts are whole cents.
type Document struct {
	Kind        string // quote, order, invoice or credit
	Number      string
	Title       string
	Reference   string // Theirs.
	Issued      string // 2026-12-30
	Due         string
	Delivered   string
	DeliveredTo string
	Currency    string
	Language    string
	Seller      Party
	Buyer       Party
	Lines       []Line
	Discount    float64 // Percent on everything.
	Intro       string
	Footer      string
	Note        string // Why there is no tax, for a small business.
	Of          *Reference
	Bank        Bank
	Paid        int64
}

type Reference struct{ Number, Issued string }

type Bank struct{ Holder, IBAN, BIC, Name string }

type Party struct {
	Name, Person                            string
	Street, More, Postcode, City, Region    string
	Country                                 string // Two letters.
	TaxID, LocalTaxID, CompanyNumber, Court string
	Email, Phone, Website                   string
	Logo, Colour                            string // A data address, and #rrggbb. Of the seller.
	Reference                               string // The number that a public office wants on the invoice.
}

type Line struct {
	Text     string
	Quantity float64
	Unit     string
	Price    int64
	Per      float64 // The price is for so many, such as 100. 0 is one.
	Discount float64 // Percent.
	Tax      float64 // Percent.
	TaxKind  string  // standard, reduced, super-reduced, zero, exempt, reverse-charge, export, intra-community, none
}

// Totals are what the lines come to.
type Totals struct {
	Lines []int64 // Of each line, without tax.
	Off   int64   // The discount on everything.
	Net   int64
	Tax   int64
	Gross int64
	Taxes []Tax
}

type Tax struct {
	Rate   float64
	Kind   string
	Base   int64
	Amount int64
}

// Free says whether a kind of tax has no percentage.
func Free(kind string) bool {
	switch kind {
	case "exempt", "reverse-charge", "export", "intra-community", "none":
		return true
	}
	return false
}

var keys = map[string]cbc.Key{"zero": tax.KeyZero, "exempt": tax.KeyExempt, "reverse-charge": tax.KeyReverseCharge, "export": tax.KeyExport, "intra-community": tax.KeyIntraCommunity, "none": tax.KeyOutsideScope}

func decimal(f float64) (num.Amount, error) {
	if math.IsNaN(f) || math.IsInf(f, 0) || math.Abs(f) > 1e12 {
		return num.Amount{}, errors.New("a number is too large")
	}
	return num.AmountFromString(strconv.FormatFloat(f, 'f', -1, 64))
}

func percentage(f float64) (*num.Percentage, error) {
	if f < 0 || f > 100 {
		return nil, fmt.Errorf("%v%% is no percentage between 0 and 100", f)
	}
	p, err := num.PercentageFromString(strconv.FormatFloat(f, 'f', -1, 64) + "%")
	return &p, err
}

func combo(kind string, rate float64) (tax.Set, error) {
	if key, special := keys[kind]; special {
		return tax.Set{{Category: tax.CategoryVAT, Key: key}}, nil
	}
	if rate == 0 {
		return tax.Set{{Category: tax.CategoryVAT, Key: tax.KeyZero}}, nil
	}
	p, err := percentage(rate)
	return tax.Set{{Category: tax.CategoryVAT, Key: tax.KeyStandard, Percent: p}}, err
}

// build makes the calculated invoice. Parties are only in it for an e-invoice, because the
// sums do not depend on them.
func build(d Document) (*bill.Invoice, error) {
	code := currency.Code(strings.ToUpper(d.Currency))
	if code.Def() == nil {
		return nil, fmt.Errorf("there is no currency %q", d.Currency)
	}
	digits := code.Def().Subunits
	inv := &bill.Invoice{Type: bill.InvoiceTypeStandard, Currency: code, Code: cbc.Code(d.Number), Tax: &bill.Tax{Rounding: tax.RoundingRuleCurrency}}
	if d.Kind == "credit" {
		inv.Type = bill.InvoiceTypeCreditNote
	}
	day, err := date(d.Issued)
	if err != nil {
		return nil, err
	}
	if day == nil {
		return nil, errors.New("the paper has no date")
	}
	inv.IssueDate = *day
	bases := map[string]num.Amount{}
	var order []string
	sets := map[string]Line{}
	for i, line := range d.Lines {
		at := fmt.Sprintf("line %d: ", i+1)
		quantity, err := decimal(line.Quantity)
		if err != nil {
			return nil, errors.New(at + err.Error())
		}
		price := num.MakeAmount(line.Price, digits)
		taxes, err := combo(line.TaxKind, line.Tax)
		if err != nil {
			return nil, errors.New(at + err.Error())
		}
		row := &bill.Line{Quantity: quantity, Item: &org.Item{Name: line.Text, Price: &price}, Taxes: taxes}
		row.Item.Unit = unitCode(line.Unit)
		net := price.Rescale(digits + 6).Multiply(quantity)
		if line.Per != 0 && line.Per != 1 {
			per, err := decimal(line.Per)
			if err != nil || line.Per < 0 {
				return nil, errors.New(at + "the price is for a wrong number of pieces")
			}
			row.Item.Per = &per
			net = net.Divide(per)
		}
		net = net.Rescale(digits)
		if line.Discount != 0 {
			p, err := percentage(line.Discount)
			if err != nil {
				return nil, errors.New(at + err.Error())
			}
			row.Discounts = []*bill.LineDiscount{{Percent: p, Reason: "Discount"}}
			net = net.Subtract(p.Of(net).Rescale(digits))
		}
		inv.Lines = append(inv.Lines, row)
		key := fmt.Sprint(line.TaxKind, " ", line.Tax)
		if _, there := sets[key]; !there {
			order, sets[key], bases[key] = append(order, key), line, num.MakeAmount(0, digits)
		}
		bases[key] = bases[key].Add(net)
	}
	if d.Discount != 0 { // One for each tax rate, as the tax falls with it.
		p, err := percentage(d.Discount)
		if err != nil {
			return nil, err
		}
		for _, key := range order {
			base := bases[key]
			taxes, err := combo(sets[key].TaxKind, sets[key].Tax)
			if err != nil {
				return nil, err
			}
			inv.Discounts = append(inv.Discounts, &bill.Discount{Percent: p, Base: &base, Taxes: taxes, Reason: "Discount"})
		}
	}
	return inv, nil
}

func date(text string) (*cal.Date, error) {
	if text == "" {
		return nil, nil
	}
	var day cal.Date
	if err := day.UnmarshalText([]byte(text)); err != nil {
		return nil, fmt.Errorf("%q is no date", text)
	}
	return &day, nil
}

// Calculate adds a paper up.
func Calculate(d Document) (Totals, error) {
	t := Totals{Lines: []int64{}, Taxes: []Tax{}}
	if len(d.Lines) == 0 {
		return t, nil
	}
	if d.Issued == "" {
		d.Issued = "2000-01-01" // The sums do not depend on it.
	}
	inv, err := build(d)
	if err != nil {
		return t, err
	}
	if err := inv.Calculate(); err != nil {
		return t, err
	}
	digits := inv.Currency.Def().Subunits
	cents := func(a num.Amount) int64 { return a.Rescale(digits).Value() }
	for _, line := range inv.Lines {
		t.Lines = append(t.Lines, cents(*line.Total))
	}
	if inv.Totals.Discount != nil {
		t.Off = cents(*inv.Totals.Discount)
	}
	t.Net, t.Tax, t.Gross = cents(inv.Totals.Total), cents(inv.Totals.Tax), cents(inv.Totals.TotalWithTax)
	if inv.Totals.Taxes != nil {
		for _, category := range inv.Totals.Taxes.Categories {
			for _, rate := range category.Rates {
				one := Tax{Kind: "standard", Base: cents(rate.Base), Amount: cents(rate.Amount)}
				for kind, key := range keys {
					if rate.Key == key {
						one.Kind = kind
					}
				}
				if rate.Percent != nil {
					one.Rate, _ = strconv.ParseFloat(strings.TrimSuffix(rate.Percent.String(), "%"), 64)
				}
				t.Taxes = append(t.Taxes, one)
			}
		}
	}
	return t, nil
}

// unitCode knows the units that people write. Any other is only printed.
func unitCode(unit string) cbc.Key {
	switch strings.ToLower(strings.Trim(unit, ". ")) {
	case "h", "hour", "hours", "std", "stunde", "stunden", "hora", "horas", "heure", "heures":
		return org.UnitHour
	case "day", "days", "tag", "tage", "día", "días", "dia", "dias", "jour", "jours":
		return org.UnitDay
	case "month", "months", "monat", "monate", "mes", "meses", "mês", "mois":
		return org.UnitMonth
	case "kg":
		return org.UnitKilogram
	case "g":
		return org.UnitGram
	case "m":
		return org.UnitMetre
	case "km":
		return org.UnitKilometre
	case "m²", "m2":
		return org.UnitSquareMetre
	case "l":
		return org.UnitLitre
	}
	return org.UnitPiece
}
