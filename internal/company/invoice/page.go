package invoice

import (
	"bytes"
	"cmp"
	_ "embed"
	"fmt"
	"html/template"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/invopop/gobl/l10n"
)

//go:embed page.html
var pageText string

var page = template.Must(template.New("paper").Parse(pageText))

type printed struct {
	Document
	T         Totals
	Lang      string
	W         map[string]string
	Heading   string
	Accent    template.CSS
	Facts     [][2]string
	Rows      []printedRow
	TaxShown  bool
	Sums      [][2]string
	Total     [2]string
	Reasons   []string
	SellerTo  []string // Its address in one line above the customer's.
	BuyerTo   []string
	Pay       [][2]string
	QR        template.HTML
	LogoImage template.URL
	About     [][]string
}

type printedRow struct{ Text, More, Quantity, Price, Tax, Total string }

var colour = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// Page writes a paper as HTML for A4, or Letter in the countries that use it. It loads nothing.
func Page(d Document) (string, error) {
	sums, err := Calculate(d)
	if err != nil {
		return "", err
	}
	lang, w := language(cmp.Or(d.Language, d.Seller.Country))
	money := func(cents int64) string { return Money(cents, d.Currency, lang) }
	p := printed{Document: d, T: sums, Lang: lang, W: w, Heading: w[d.Kind], Accent: "#1f1f23"}
	if colour.MatchString(d.Seller.Colour) {
		p.Accent = template.CSS(d.Seller.Colour)
	}
	if strings.HasPrefix(d.Seller.Logo, "data:image/") {
		p.LogoImage = template.URL(d.Seller.Logo)
	}
	fact := func(key, value string) {
		if value != "" {
			p.Facts = append(p.Facts, [2]string{w[key], value})
		}
	}
	fact("number", d.Number)
	fact("date", Day(d.Issued, lang))
	delivered := Day(d.Delivered, lang)
	if d.DeliveredTo != "" && d.DeliveredTo != d.Delivered {
		delivered += " – " + Day(d.DeliveredTo, lang)
	}
	fact("delivered", delivered)
	due := "due"
	if d.Kind == "quote" {
		due = "valid"
	}
	if d.Kind != "credit" {
		fact(due, Day(d.Due, lang))
	}
	fact("reference", d.Reference)
	if d.Of != nil && d.Of.Number != "" {
		fact("of", strings.TrimSuffix(d.Of.Number+", "+Day(d.Of.Issued, lang), ", "))
	}
	for i, line := range d.Lines {
		text, more, _ := strings.Cut(line.Text, "\n")
		row := printedRow{Text: text, More: more, Quantity: strings.TrimSpace(number(line.Quantity, lang) + " " + line.Unit), Price: money(line.Price), Total: money(sums.Lines[i])}
		if line.Per != 0 && line.Per != 1 {
			row.Price += " / " + number(line.Per, lang)
		}
		if line.Discount != 0 {
			row.More = strings.TrimSpace(row.More + "\n" + w["off"] + " " + number(line.Discount, lang) + " %")
		}
		if !Free(line.TaxKind) {
			row.Tax = number(line.Tax, lang) + " %"
			p.TaxShown = true
		}
		p.Rows = append(p.Rows, row)
	}
	if sums.Off != 0 {
		p.Sums = append(p.Sums, [2]string{w["off"] + " " + number(d.Discount, lang) + " %", money(-sums.Off)})
	}
	if p.TaxShown {
		p.Sums = append(p.Sums, [2]string{w["net"], money(sums.Net)})
	}
	for _, tax := range sums.Taxes {
		if Free(tax.Kind) {
			if d.Note == "" {
				p.Reasons = append(p.Reasons, w[tax.Kind])
			}
			continue
		}
		label := w["tax"] + " " + number(tax.Rate, lang) + " %"
		if len(sums.Taxes) > 1 {
			label += " · " + money(tax.Base)
		}
		p.Sums = append(p.Sums, [2]string{label, money(tax.Amount)})
	}
	if d.Note != "" {
		p.Reasons = append(p.Reasons, d.Note)
	}
	p.Total = [2]string{w["gross"], money(sums.Gross)}
	if d.Paid != 0 {
		p.Sums = append(p.Sums, p.Total, [2]string{w["paid"], money(-d.Paid)})
		p.Total = [2]string{w["open"], money(sums.Gross - d.Paid)}
	}
	p.SellerTo = filled(d.Seller.Name, d.Seller.Street, strings.TrimSpace(d.Seller.Postcode+" "+d.Seller.City))
	p.BuyerTo = filled(d.Buyer.Name, d.Buyer.Person, d.Buyer.Street, d.Buyer.More, strings.TrimSpace(d.Buyer.Postcode+" "+d.Buyer.City), d.Buyer.Region)
	if !strings.EqualFold(d.Buyer.Country, d.Seller.Country) && d.Buyer.Country != "" {
		name := strings.ToUpper(d.Buyer.Country)
		if known := l10n.Countries().Code(l10n.Code(name)); known != nil {
			name = known.Name
		}
		p.BuyerTo = append(p.BuyerTo, name)
	}
	if d.Buyer.TaxID != "" {
		p.BuyerTo = append(p.BuyerTo, w["taxId"]+" "+d.Buyer.TaxID)
	}
	if d.Kind == "invoice" && d.Bank.IBAN != "" && sums.Gross > d.Paid {
		p.Pay = [][2]string{{w["holder"], cmp.Or(d.Bank.Holder, d.Seller.Name)}, {"IBAN", grouped(d.Bank.IBAN)}}
		if d.Bank.BIC != "" {
			p.Pay = append(p.Pay, [2]string{"BIC", d.Bank.BIC})
		}
		p.Pay = append(p.Pay, [2]string{w["number"], d.Number})
		p.QR = template.HTML(paymentCode(d, sums.Gross-d.Paid))
	}
	s := d.Seller
	line := func(key, value string) string {
		if value == "" {
			return ""
		}
		return w[key] + " " + value
	}
	for _, column := range [][]string{
		filled(cmp.Or(s.Name), s.Street, s.More, strings.TrimSpace(s.Postcode+" "+s.City)),
		filled(s.Phone, s.Email, s.Website),
		filled(line("taxId", s.TaxID), line("localTaxId", s.LocalTaxID), s.CompanyNumber, s.Court),
	} {
		if len(column) > 0 {
			p.About = append(p.About, column)
		}
	}
	var out bytes.Buffer
	err = page.Execute(&out, p)
	return out.String(), err
}

func filled(texts ...string) []string {
	var out []string
	for _, text := range texts {
		if strings.TrimSpace(text) != "" {
			out = append(out, text)
		}
	}
	return out
}

func grouped(iban string) string {
	iban = compact(iban)
	var parts []string
	for len(iban) > 4 {
		parts, iban = append(parts, iban[:4]), iban[4:]
	}
	return strings.Join(append(parts, iban), " ")
}

// marks are the separators of thousands and of decimals.
func marks(lang string) (string, string) {
	switch lang {
	case "de", "es", "it", "pt", "nl":
		return ".", ","
	case "fr":
		return " ", ","
	}
	return ",", "."
}

func number(f float64, lang string) string {
	text := strconv.FormatFloat(math.Abs(f), 'f', -1, 64)
	whole, rest, both := strings.Cut(text, ".")
	thousand, point := marks(lang)
	text = thousands(whole, thousand)
	if both {
		text += point + rest
	}
	if f < 0 {
		text = "−" + text
	}
	return text
}

func thousands(digits, mark string) string {
	for at := len(digits) - 3; at > 0; at -= 3 {
		digits = digits[:at] + mark + digits[at:]
	}
	return digits
}

var signs = map[string]string{"EUR": "€", "USD": "$", "GBP": "£", "JPY": "¥", "BRL": "R$", "KRW": "₩", "INR": "₹", "CNY": "CN¥", "TWD": "NT$"}

// Digits are the decimals of a currency.
func Digits(code string) int {
	switch strings.ToUpper(code) {
	case "JPY", "KRW", "VND", "CLP", "ISK", "XAF", "XOF", "XPF", "PYG", "UGX", "RWF", "KMF", "GNF", "DJF", "BIF", "VUV":
		return 0
	case "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND":
		return 3
	}
	return 2
}

// Money writes an amount as people do in this language: 1.240,00 € or $1,240.00.
func Money(cents int64, code, lang string) string {
	digits := Digits(code)
	text := fmt.Sprintf("%0*d", digits+1, max(cents, -cents))
	whole, rest := text[:len(text)-digits], text[len(text)-digits:]
	thousand, point := marks(lang)
	text = thousands(whole, thousand)
	if digits > 0 {
		text += point + rest
	}
	sign, known := signs[strings.ToUpper(code)]
	if !known {
		sign = strings.ToUpper(code)
	}
	if point == "," || !known {
		text += " " + sign
	} else {
		text = sign + text
	}
	if cents < 0 {
		text = "−" + text
	}
	return text
}

// Day writes a date in this language.
func Day(text, lang string) string {
	day, err := time.Parse(time.DateOnly, text)
	if err != nil {
		return ""
	}
	switch lang {
	case "de":
		return day.Format("02.01.2006")
	case "es", "fr", "it", "pt":
		return day.Format("02/01/2006")
	case "nl":
		return day.Format("02-01-2006")
	case "ja", "zh", "zh-tw":
		return day.Format("2006年1月2日")
	case "ko":
		return day.Format("2006. 1. 2.")
	}
	return day.Format("2 January 2006")
}
