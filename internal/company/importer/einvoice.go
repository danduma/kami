package importer

import (
	"bytes"
	"compress/zlib"
	"errors"
	"io"
	"strconv"
	"strings"
)

// Bill is what an e-invoice says, in the European formats UBL and CII. Amounts are cents.
type Bill struct {
	Credit   bool       `json:"credit,omitempty"`
	Number   string     `json:"number"`
	Issued   string     `json:"issued"`
	Due      string     `json:"due,omitempty"`
	Currency string     `json:"currency"`
	Seller   Contact    `json:"seller"`
	IBAN     string     `json:"iban,omitempty"`
	Buyer    string     `json:"buyer,omitempty"`
	Net      int64      `json:"net"`
	Tax      int64      `json:"tax"`
	Gross    int64      `json:"gross"`
	Taxes    []BillTax  `json:"taxes,omitempty"`
	Lines    []BillLine `json:"lines,omitempty"`
}

type BillTax struct {
	Rate   float64 `json:"rate"`
	Base   int64   `json:"base"`
	Amount int64   `json:"amount"`
}

type BillLine struct {
	Text     string  `json:"text"`
	Quantity float64 `json:"quantity"`
	Net      int64   `json:"net"`
}

// ErrNoBill says that a file has no e-invoice in it. A picture or an ordinary PDF has none.
var ErrNoBill = errors.New("there is no e-invoice in this file")

// EInvoice reads an XML file, or the XML inside a PDF such as ZUGFeRD or Factur-X.
func EInvoice(content []byte) (Bill, error) {
	if bytes.HasPrefix(content, []byte("%PDF")) {
		inside := inPDF(content)
		if inside == nil {
			return Bill{}, ErrNoBill
		}
		content = inside
	}
	if !bytes.Contains(content[:min(len(content), 4000)], []byte("<")) {
		return Bill{}, ErrNoBill
	}
	root, err := tree(content)
	if err != nil {
		return Bill{}, ErrNoBill
	}
	for _, one := range root.in {
		switch one.name {
		case "Invoice", "CreditNote":
			return ubl(one)
		case "CrossIndustryInvoice":
			return cii(one)
		}
	}
	return Bill{}, ErrNoBill
}

// inPDF finds the attached invoice. It is a stream of its own in the file, usually packed.
func inPDF(content []byte) []byte {
	for {
		_, after, there := bytes.Cut(content, []byte("stream"))
		if !there {
			return nil
		}
		after = bytes.TrimPrefix(bytes.TrimPrefix(after, []byte("\r")), []byte("\n"))
		end := bytes.Index(after, []byte("endstream"))
		if end < 0 {
			return nil
		}
		data := after[:end]
		if r, err := zlib.NewReader(bytes.NewReader(data)); err == nil {
			data, _ = io.ReadAll(io.LimitReader(r, 20<<20))
		}
		if head := data[:min(len(data), 2000)]; bytes.Contains(head, []byte("CrossIndustryInvoice")) || bytes.Contains(head, []byte("urn:oasis:names:specification:ubl:schema:xsd:")) {
			return data
		}
		content = after[end+len("endstream"):]
	}
}

func (b *Bill) cents(text string) int64 {
	n, _ := Cents(text, b.Currency, false)
	return n
}

func number(text string) float64 { f, _ := strconv.ParseFloat(strings.TrimSpace(text), 64); return f }

func (b Bill) whole() (Bill, error) {
	if b.Number == "" || b.Issued == "" || b.Currency == "" {
		return b, errors.New("this e-invoice has no number, date or currency")
	}
	if b.Credit { // Money that comes back.
		b.Net, b.Tax, b.Gross = -b.Net, -b.Tax, -b.Gross
		for i := range b.Taxes {
			b.Taxes[i].Base, b.Taxes[i].Amount = -b.Taxes[i].Base, -b.Taxes[i].Amount
		}
	}
	return b, nil
}

func ubl(n *node) (Bill, error) {
	b := Bill{Credit: n.name == "CreditNote" || n.first("InvoiceTypeCode") == "381", Number: n.first("ID"), Issued: n.first("IssueDate"), Due: n.first("DueDate", "PaymentMeans/PaymentDueDate"), Currency: n.first("DocumentCurrencyCode")}
	s := n.one("AccountingSupplierParty/Party")
	b.Seller = Contact{Name: s.first("PartyLegalEntity/RegistrationName", "PartyName/Name"), Street: s.first("PostalAddress/StreetName"), Postcode: s.first("PostalAddress/PostalZone"), City: s.first("PostalAddress/CityName"), Country: s.first("PostalAddress/Country/IdentificationCode"), TaxID: s.first("PartyTaxScheme/CompanyID"),
		Email: split(s.first("Contact/ElectronicMail"), ","), Phone: split(s.first("Contact/Telephone"), ",")}
	b.Buyer = n.first("AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName", "AccountingCustomerParty/Party/PartyName/Name")
	b.IBAN = strings.ReplaceAll(n.first("PaymentMeans/PayeeFinancialAccount/ID"), " ", "")
	total := n.one("LegalMonetaryTotal")
	b.Net, b.Gross = b.cents(total.first("TaxExclusiveAmount")), b.cents(total.first("TaxInclusiveAmount", "PayableAmount"))
	b.Tax = b.Gross - b.Net
	for _, sums := range n.all("TaxTotal") {
		parts := sums.all("TaxSubtotal")
		for _, t := range parts {
			b.Taxes = append(b.Taxes, BillTax{number(t.first("TaxCategory/Percent")), b.cents(t.first("TaxableAmount")), b.cents(t.first("TaxAmount"))})
		}
		if len(parts) > 0 {
			break // A second one is the same in another currency.
		}
	}
	for _, path := range []string{"InvoiceLine", "CreditNoteLine"} {
		for _, l := range n.all(path) {
			b.Lines = append(b.Lines, BillLine{squeeze(l.first("Item/Name", "Item/Description")), number(l.first("InvoicedQuantity", "CreditedQuantity")), b.cents(l.first("LineExtensionAmount"))})
		}
	}
	return b.whole()
}

func cii(n *node) (Bill, error) {
	day := func(text string) string {
		if on, ok := Date(text, "20060102"); ok {
			return on
		}
		on, _ := Date(text, "2006-01-02")
		return on
	}
	deal := n.one("SupplyChainTradeTransaction")
	pay, agreed := deal.one("ApplicableHeaderTradeSettlement"), deal.one("ApplicableHeaderTradeAgreement")
	b := Bill{Credit: n.first("ExchangedDocument/TypeCode") == "381", Number: n.first("ExchangedDocument/ID"), Issued: day(n.first("ExchangedDocument/IssueDateTime/DateTimeString")), Due: day(pay.first("SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString")), Currency: pay.first("InvoiceCurrencyCode")}
	s := agreed.one("SellerTradeParty")
	b.Seller = Contact{Name: s.first("Name", "SpecifiedLegalOrganization/TradingBusinessName"), Street: s.first("PostalTradeAddress/LineOne"), Postcode: s.first("PostalTradeAddress/PostcodeCode"), City: s.first("PostalTradeAddress/CityName"), Country: s.first("PostalTradeAddress/CountryID"),
		Email: split(s.first("DefinedTradeContact/EmailURIUniversalCommunication/URIID"), ","), Phone: split(s.first("DefinedTradeContact/TelephoneUniversalCommunication/CompleteNumber"), ",")}
	for _, id := range s.all("SpecifiedTaxRegistration/ID") {
		if b.Seller.TaxID == "" || id.attrs["schemeID"] == "VA" {
			b.Seller.TaxID = id.text
		}
	}
	b.Buyer = agreed.first("BuyerTradeParty/Name")
	b.IBAN = strings.ReplaceAll(pay.first("SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID"), " ", "")
	total := pay.one("SpecifiedTradeSettlementHeaderMonetarySummation")
	b.Net, b.Gross = b.cents(total.first("TaxBasisTotalAmount")), b.cents(total.first("GrandTotalAmount", "DuePayableAmount"))
	b.Tax = b.Gross - b.Net
	for _, t := range pay.all("ApplicableTradeTax") {
		b.Taxes = append(b.Taxes, BillTax{number(t.first("RateApplicablePercent")), b.cents(t.first("BasisAmount")), b.cents(t.first("CalculatedAmount"))})
	}
	for _, l := range deal.all("IncludedSupplyChainTradeLineItem") {
		b.Lines = append(b.Lines, BillLine{squeeze(l.first("SpecifiedTradeProduct/Name")), number(l.first("SpecifiedLineTradeDelivery/BilledQuantity")), b.cents(l.first("SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount"))})
	}
	return b.whole()
}
