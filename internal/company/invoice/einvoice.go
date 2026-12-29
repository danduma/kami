package invoice

import (
	"cmp"
	"errors"
	"slices"
	"strings"

	"github.com/invopop/gobl"
	xinvoice "github.com/invopop/gobl.de.xinvoice"
	ubl "github.com/invopop/gobl.ubl"
	"github.com/invopop/gobl/addons/eu/en16931"
	"github.com/invopop/gobl/bill"
	"github.com/invopop/gobl/cbc"
	"github.com/invopop/gobl/l10n"
	"github.com/invopop/gobl/org"
	"github.com/invopop/gobl/pay"
	"github.com/invopop/gobl/regimes/de"
	"github.com/invopop/gobl/tax"
)

// EInvoice is an invoice as data, in the European standard.
type EInvoice struct {
	Name string
	Mime string
	Data []byte
}

// europe uses the standard EN 16931.
var europe = []string{"AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IS", "IT", "LI", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK"}

// ErrNoFormat says that there is no e-invoice for the seller's country here.
var ErrNoFormat = errors.New("Kami makes e-invoices for sellers in the European Union, Iceland, Liechtenstein and Norway")

// Missing is what the e-invoice needs and does not have, in plain words.
func Missing(d Document) []string {
	var missing []string
	need := func(value, what string) {
		if strings.TrimSpace(value) == "" {
			missing = append(missing, what)
		}
	}
	need(d.Seller.Country, "your country")
	need(d.Seller.City, "your town")
	need(d.Seller.Postcode, "your postcode")
	need(cmp.Or(d.Seller.TaxID, d.Seller.LocalTaxID), "your tax number")
	need(d.Seller.Email, "your mail address")
	need(d.Buyer.Name, "the customer's name")
	need(d.Buyer.Country, "the customer's country")
	need(d.Buyer.City, "the customer's town")
	need(d.Buyer.Postcode, "the customer's postcode")
	if strings.EqualFold(d.Seller.Country, "DE") {
		need(d.Seller.Person, "a contact person of yours")
		need(d.Seller.Phone, "your phone number")
		need(d.Buyer.Email, "the customer's mail address")
	}
	return missing
}

// Electronic makes the e-invoice: XRechnung for a seller in Germany, and otherwise the plain
// European one. The error says in words what stands in the way.
func Electronic(d Document) (*EInvoice, error) {
	country := strings.ToUpper(d.Seller.Country)
	if !slices.Contains(europe, country) {
		return nil, ErrNoFormat
	}
	if missing := Missing(d); len(missing) > 0 {
		return nil, errors.New("the e-invoice still needs " + strings.Join(missing, ", "))
	}
	inv, err := build(d)
	if err != nil {
		return nil, err
	}
	if err := address(inv, d); err != nil {
		return nil, err
	}
	env, err := gobl.Envelop(inv)
	if err != nil {
		return nil, err
	}
	if country == "DE" {
		made, err := xinvoice.Convert(env, xinvoice.FormatXRechnungUBL)
		if err != nil {
			return nil, err
		}
		return &EInvoice{Name: "xrechnung.xml", Mime: "application/xml", Data: made.Data}, nil
	}
	if err := env.Validate(); err != nil {
		return nil, err
	}
	made, err := ubl.ExportInvoice(env)
	if err != nil {
		return nil, err
	}
	data, err := ubl.Encode(made)
	if err != nil {
		return nil, err
	}
	return &EInvoice{Name: "e-invoice.xml", Mime: "application/xml", Data: data}, nil
}

// address adds what only an e-invoice needs to the sums.
func address(inv *bill.Invoice, d Document) error {
	inv.Regime = tax.WithRegime(l10n.TaxCountryCode(strings.ToUpper(d.Seller.Country)))
	inv.Addons = tax.WithAddons(en16931.V2017)
	inv.Supplier, inv.Customer = seller(d.Seller), buyer(d.Buyer)
	inv.Ordering = &bill.Ordering{Code: cbc.Code(cmp.Or(d.Buyer.Reference, d.Reference, d.Number))}
	if d.Of != nil && d.Of.Number != "" {
		day, err := date(d.Of.Issued)
		if err != nil {
			return err
		}
		inv.Preceding = []*org.DocumentRef{{Type: bill.InvoiceTypeStandard, Code: cbc.Code(d.Of.Number), IssueDate: day}}
	}
	due, err := date(d.Due)
	if err != nil {
		return err
	}
	terms := &pay.Terms{Notes: d.Footer}
	if due != nil {
		full := pay.DueDate{Date: due}
		full.Percent, _ = percentage(100)
		terms.DueDates = []*pay.DueDate{&full}
	} else if terms.Notes == "" {
		terms.Notes = "Due on receipt"
	}
	inv.Payment = &bill.PaymentDetails{Terms: terms}
	if d.Bank.IBAN != "" {
		inv.Payment.Instructions = &pay.Instructions{Key: pay.MeansKeyCreditTransfer.With(pay.MeansKeySEPA), CreditTransfer: []*pay.CreditTransfer{{
			IBAN: cbc.Code(compact(d.Bank.IBAN)), BIC: cbc.Code(compact(d.Bank.BIC)), Name: cmp.Or(d.Bank.Holder, d.Seller.Name)}}}
	} else {
		inv.Payment.Instructions = &pay.Instructions{Key: pay.MeansKeyOther, Detail: "As agreed"}
	}
	from, err := date(d.Delivered)
	if err != nil {
		return err
	}
	if from != nil {
		to := buyer(d.Buyer)
		inv.Delivery = &bill.DeliveryDetails{Date: from, Receiver: &org.Party{Name: to.Name, Addresses: to.Addresses}}
	}
	for _, line := range d.Lines {
		if key, special := keys[line.TaxKind]; special && Free(line.TaxKind) {
			inv.Tax.Notes = append(inv.Tax.Notes, &tax.Note{Category: tax.CategoryVAT, Key: key, Text: cmp.Or(d.Note, Reason(line.TaxKind, "en"))})
			break
		}
	}
	for _, text := range []string{d.Intro, d.Note} {
		if text != "" {
			inv.Notes = append(inv.Notes, &org.Note{Key: org.NoteKeyGeneral, Text: text})
		}
	}
	return nil
}

func compact(text string) string { return strings.ToUpper(strings.ReplaceAll(text, " ", "")) }

// taxIdentity reads a VAT number with or without its country in front.
func taxIdentity(id, country string) *tax.Identity {
	id = compact(strings.NewReplacer(".", "", "-", "").Replace(id))
	if id == "" {
		return nil
	}
	country = strings.ToUpper(country)
	prefix := country
	if country == "GR" {
		prefix = "EL"
	}
	return &tax.Identity{Country: l10n.TaxCountryCode(prefix), Code: cbc.Code(strings.TrimPrefix(id, prefix))}
}

func party(p Party) *org.Party {
	out := &org.Party{Name: p.Name, Addresses: []*org.Address{{Street: p.Street, StreetExtra: p.More, Locality: p.City, Region: p.Region, Code: cbc.Code(p.Postcode), Country: l10n.ISOCountryCode(strings.ToUpper(p.Country))}}}
	if p.Email != "" {
		out.Emails = []*org.Email{{Address: p.Email}}
		out.Inboxes = []*org.Inbox{{Email: p.Email}}
	}
	if p.Phone != "" {
		out.Telephones = []*org.Telephone{{Number: p.Phone}}
	}
	out.TaxID = taxIdentity(p.TaxID, p.Country)
	return out
}

func seller(p Party) *org.Party {
	out := party(p)
	if p.Person != "" {
		given, surname, both := strings.Cut(p.Person, " ")
		if !both {
			given, surname = "", p.Person
		}
		out.People = []*org.Person{{Name: &org.Name{Given: given, Surname: surname}}}
	}
	if p.LocalTaxID != "" {
		local := &org.Identity{Scope: org.IdentityScopeTax, Code: cbc.Code(p.LocalTaxID)}
		if strings.EqualFold(p.Country, "DE") {
			local.Key = de.IdentityKeyTaxNumber
		}
		out.Identities = append(out.Identities, local)
		if p.TaxID == "" && p.CompanyNumber == "" { // The standard wants one number for the seller (BR-CO-26).
			out.Identities = append(out.Identities, &org.Identity{Code: cbc.Code(p.LocalTaxID)})
		}
	}
	if p.CompanyNumber != "" {
		out.Identities = append(out.Identities, &org.Identity{Scope: org.IdentityScopeLegal, Code: cbc.Code(p.CompanyNumber)})
	}
	return out
}

func buyer(p Party) *org.Party { return party(p) }
