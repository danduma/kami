package importer

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/unicode"
)

func latin(t *testing.T, text string) []byte {
	t.Helper()
	out, err := charmap.Windows1252.NewEncoder().String(text)
	if err != nil {
		t.Fatal(err)
	}
	return []byte(out)
}

func same(t *testing.T, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("\n got %+v\nwant %+v", got, want)
	}
}

func TestAmounts(t *testing.T) {
	for _, c := range []struct {
		text, currency string
		comma          bool
		want           int64
	}{{"1.234,56", "EUR", true, 123456}, {"1,234.56", "USD", false, 123456}, {"-12", "EUR", true, -1200}, {"(12.00)", "USD", false, -1200}, {"12,00-", "EUR", true, -1200}, {"+ 7,5 €", "EUR", true, 750}, {"1'234.50", "CHF", false, 123450}, {"1 234,5", "EUR", true, 123450},
		{"1,234", "USD", false, 123400}, {"1.234", "EUR", true, 123400}, {"1.234", "USD", false, 123}, {"1.234.567", "EUR", true, 123456700}, {"12,345", "JPY", false, 12345}, {"-0.005", "EUR", false, -1}, {"1.234", "KWD", false, 1234}, {"−3,10", "EUR", true, -310}} {
		if got, ok := Cents(c.text, c.currency, c.comma); !ok || got != c.want {
			t.Errorf("%q %s: %d %v, want %d", c.text, c.currency, got, ok, c.want)
		}
	}
	if _, ok := Cents("none", "EUR", false); ok {
		t.Error("a word is an amount")
	}
}

const camtHead = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>DE89 3704 0044 0532 0130 00</IBAN></Id><Ccy>EUR</Ccy></Acct>`

func TestCAMT(t *testing.T) {
	file := camtHead + `<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">100.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">41.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Dt><Dt>2026-12-02</Dt></Dt></Bal>
<Ntry><Amt Ccy="EUR">59.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-12-01</Dt></BookgDt><AcctSvcrRef>A1</AcctSvcrRef><NtryDtls><TxDtls><Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs><RltdPties><Dbtr><Pty><Nm>Bäckerei Korn</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>DE75512108001245126199</IBAN></Id></DbtrAcct></RltdPties><RmtInf><Ustrd>Invoice </Ustrd><Ustrd>2026-0007</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">200.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><DtTm>2026-12-02T08:00:00</DtTm></BookgDt><AcctSvcrRef>A2</AcctSvcrRef><NtryDtls><TxDtls><Amt Ccy="EUR">150.00</Amt><RltdPties><Cdtr><Nm>Ann</Nm></Cdtr></RltdPties></TxDtls><TxDtls><Amt Ccy="EUR">50.00</Amt><RltdPties><Cdtr><Nm>Bo</Nm></Cdtr></RltdPties></TxDtls></NtryDtls><AddtlNtryInf>Wages</AddtlNtryInf></Ntry>
<Ntry><Amt Ccy="EUR">9.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>PDNG</Cd></Sts><BookgDt><Dt>2026-12-03</Dt></BookgDt></Ntry></Stmt></BkToCstmrStmt></Document>`
	want := []Statement{{Format: "CAMT", Account: "DE89370400440532013000", Currency: "EUR", Balance: &Balance{"2026-12-02", -4100}, Lines: []Line{
		{Day: "2026-12-01", Amount: 5900, Name: "Bäckerei Korn", Text: "Invoice 2026-0007", IBAN: "DE75512108001245126199", BankID: "A1"},
		{Day: "2026-12-02", Amount: -15000, Name: "Ann", Text: "Wages", BankID: "A2/1"}, {Day: "2026-12-02", Amount: -5000, Name: "Bo", Text: "Wages", BankID: "A2/2"}}}}
	got, err := Statements([]byte(file))
	if err != nil {
		t.Fatal(err)
	}
	same(t, got, want)
	// A ZIP with one file for each day, and an old character set in one of them.
	var pack bytes.Buffer
	w := zip.NewWriter(&pack)
	next := strings.Replace(camtHead, "UTF-8", "ISO-8859-1", 1) + `<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-04</Dt></BookgDt><AddtlNtryInf>Müller</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>`
	for name, content := range map[string][]byte{"1.xml": []byte(file), "2.xml": latin(t, next)} {
		f, _ := w.Create(name)
		f.Write(content)
	}
	w.Close()
	if got, err = Statements(pack.Bytes()); err != nil || len(got) != 1 || len(got[0].Lines) != 4 || got[0].Lines[3].Text != "Müller" {
		t.Fatal(got, err)
	}
}

func TestMT940(t *testing.T) {
	file := ":20:STARTUMS\r\n:25:37040044/0532013000EUR\r\n:28C:1/1\r\n:60F:C261230EUR1000,00\r\n:61:2612311231D119,00NDDTNONREF\r\n:86:105?00SEPA DIRECT DEBIT?20EREF+77?21SVWZ+Paper, order ?2212/26?31DE75512108001245126199?32PAPER MILL?33 GMBH\r\n:61:2612310102CR50,5NTRFKREF//X1\r\n:86:/TRTP/SEPA/IBAN/NL91ABNA0417164300/NAME/J. de Vries/REMI/Invoice\r\n 2026-0008/EREF/NOTPROVIDED\r\n:61:270102RC5,00NMSC\r\n:86:Fee taken back twice\r\n:62F:C270102EUR926,50\r\n-"
	got, err := Statements(latin(t, file))
	if err != nil {
		t.Fatal(err)
	}
	same(t, got, []Statement{{Format: "MT940", Account: "0532013000", Bank: "37040044", Currency: "EUR", Balance: &Balance{"2027-01-02", 92650}, Lines: []Line{
		{Day: "2026-12-31", Amount: -11900, Name: "PAPER MILL GMBH", Text: "Paper, order 12/26", IBAN: "DE75512108001245126199", Reference: "77"},
		{Day: "2027-01-02", Amount: 5050, Name: "J. de Vries", Text: "Invoice 2026-0008", IBAN: "NL91ABNA0417164300", Reference: "KREF"},
		{Day: "2027-01-02", Amount: -500, Text: "Fee taken back twice"}}}})
}

func TestOFXAndQIF(t *testing.T) {
	got, err := Statements([]byte("OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>First Bank</FI></SONRS></SIGNONMSGSRSV1><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><ACCTID>123</BANKACCTFROM><BANKTRANLIST>\n<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261230120000[-5:EST]<TRNAMT>-1,012.50<FITID>f1<NAME>Rent &amp; Co\n<MEMO>December</STMTTRN>\n</BANKTRANLIST><LEDGERBAL><BALAMT>87.50<DTASOF>20261230</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"))
	if err != nil {
		t.Fatal(err)
	}
	same(t, got, []Statement{{Format: "OFX", Account: "123", Bank: "First Bank", Currency: "USD", Balance: &Balance{"2026-12-30", 8750}, Lines: []Line{{Day: "2026-12-30", Amount: -101250, Name: "Rent & Co", Text: "December", BankID: "f1"}}}})
	got, err = Statements([]byte("!Type:Bank\nD12/30'26\nT-1,234.50\nPLandlord\nMRent\n^\nD12/ 1'26\nT20.00\nPAnn\n^\n!Type:Memorized\nPNobody\n^\n"))
	if err != nil {
		t.Fatal(err)
	}
	same(t, got[0].Lines, []Line{{Day: "2026-12-01", Amount: 2000, Name: "Ann"}, {Day: "2026-12-30", Amount: -123450, Name: "Landlord", Text: "Rent"}})
}

func TestTables(t *testing.T) {
	// A German bank: rows above, an old character set, decimal commas, the newest first, a balance.
	file := latin(t, "\"Konto\";\"DE89 3704\"\r\n\r\n\"Buchungstag\";\"Wertstellung\";\"Name Zahlungsbeteiligter\";\"Verwendungszweck\";\"Betrag\";\"Währung\";\"Saldo nach Buchung\"\r\n\"13.12.2026\";\"13.12.2026\";\"Bäcker; Korn\";\"RE 7\";\"1.190,00\";\"EUR\";\"1.180,00\"\r\n\"02.12.2026\";\"02.12.2026\";\"Post\";\"\";\"-10,00\";\"EUR\";\"-10,00\"\r\n")
	if _, err := Statements(file); !errors.Is(err, ErrUnknown) {
		t.Fatal(err)
	}
	sheet, err := Table(file)
	if err != nil {
		t.Fatal(err)
	}
	columns := sheet.Guess()
	same(t, columns, Columns{Day: "Buchungstag", DayForm: "02.01.2006", Amount: "Betrag", Name: "Name Zahlungsbeteiligter", Text: []string{"Verwendungszweck"}, Currency: "Währung", Balance: "Saldo nach Buchung"})
	got, err := sheet.Statement(columns, "")
	if err != nil {
		t.Fatal(err)
	}
	same(t, got, Statement{Format: "CSV", Currency: "EUR", Balance: &Balance{"2026-12-13", 118000}, Lines: []Line{{Day: "2026-12-02", Amount: -1000, Name: "Post"}, {Day: "2026-12-13", Amount: 119000, Name: "Bäcker; Korn", Text: "RE 7"}}})

	// UTF-16 with tabs and two columns for the amount.
	wide, _ := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().String("Date\tDescription\tPaid out\tPaid in\n12/30/2026\tRent\t800.00\t\n12/02/2026\tAnn\t\t1,234\n")
	if sheet, err = Table([]byte(wide)); err != nil {
		t.Fatal(err)
	}
	if got, err = sheet.Statement(sheet.Guess(), "USD"); err != nil {
		t.Fatal(err)
	}
	same(t, got.Lines, []Line{{Day: "2026-12-02", Amount: 123400, Text: "Ann"}, {Day: "2026-12-30", Amount: -80000, Text: "Rent"}})

	// The sign is a word.
	if sheet, err = Table([]byte("Datum,Naam / Omschrijving,Af Bij,Bedrag\n20261230,Bol,Af,\"12,50\"\n20261231,Ann,Bij,\"3,00\"\n")); err != nil {
		t.Fatal(err)
	}
	if got, err = sheet.Statement(sheet.Guess(), "EUR"); err != nil || got.Lines[0].Amount != -1250 || got.Lines[1].Amount != 300 {
		t.Fatal(got, err)
	}
	if form, unsure := Dates([]string{"01/02/2026", "03/04/2026"}); form != "02/01/2006" || !unsure {
		t.Fatal(form, unsure)
	}
	if form, unsure := Dates([]string{"01/02/2026", "03/14/2026"}); form != "01/02/2006" || unsure {
		t.Fatal(form, unsure)
	}
}

func TestContacts(t *testing.T) {
	got := Cards(latin(t, "BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:K=C3=B6hler;Ann;;;\r\nitem1.EMAIL;TYPE=INTERNET:ann@korn.test\r\nTEL;CELL:+49 40 1\r\nADR;WORK:;;Marktplatz 1\\, Hof;Hamburg;;20097;Germany\r\nORG:Bäckerei Korn;Office\r\nEND:VCARD\r\nBEGIN:VCARD\r\nEMAIL:nobody@korn.test\r\nNOTE:A long\r\n  note\r\nEND:VCARD\r\n"))
	same(t, got, []Contact{{Name: "Ann Köhler", Firm: "Bäckerei Korn", Email: []string{"ann@korn.test"}, Phone: []string{"+49 40 1"}, Street: "Marktplatz 1, Hof", City: "Hamburg", Postcode: "20097", Country: "Germany"}, {Name: "nobody@korn.test", Email: []string{"nobody@korn.test"}, Note: "A long note"}})
	sheet, err := Table([]byte("First Name,Last Name,E-mail 1 - Value,Phone 1 - Value,Organization Name,Labels\nAnn,Berg,ann@korn.test ::: berg@korn.test,,Korn,* myContacts\n,,,0401,,\n"))
	if err != nil {
		t.Fatal(err)
	}
	same(t, sheet.Contacts(sheet.ContactColumns()), []Contact{{Name: "Ann Berg", Firm: "Korn", Email: []string{"ann@korn.test", "berg@korn.test"}}, {Name: "0401", Phone: []string{"0401"}}})
}

func TestEInvoicesThatComeIn(t *testing.T) {
	xml := `<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="r" xmlns:udt="u"><rsm:ExchangedDocument><ram:ID>4711</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20261230</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction><ram:IncludedSupplyChainTradeLineItem><ram:SpecifiedTradeProduct><ram:Name>Paper</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">10</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem><ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Paper Mill GmbH</ram:Name><ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">1/2</ram:ID></ram:SpecifiedTaxRegistration><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE1</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty></ram:ApplicableHeaderTradeAgreement><ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode><ram:ApplicableTradeTax><ram:CalculatedAmount>19.00</ram:CalculatedAmount><ram:BasisAmount>100.00</ram:BasisAmount><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount><ram:GrandTotalAmount>119.00</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`
	want := Bill{Number: "4711", Issued: "2026-12-30", Currency: "EUR", Seller: Contact{Name: "Paper Mill GmbH", TaxID: "DE1"}, Net: 10000, Tax: 1900, Gross: 11900, Taxes: []BillTax{{19, 10000, 1900}}, Lines: []BillLine{{"Paper", 10, 10000}}}
	got, err := EInvoice([]byte(xml))
	if err != nil {
		t.Fatal(err)
	}
	same(t, got, want)
	var packed bytes.Buffer
	w := zlib.NewWriter(&packed)
	w.Write([]byte(xml))
	w.Close()
	pdf := fmt.Sprintf("%%PDF-1.7\n1 0 obj <</Length 3>> stream\nabc\nendstream endobj\n2 0 obj <</Type /EmbeddedFile /Filter /FlateDecode>> stream\r\n%s\r\nendstream endobj", packed.String())
	if got, err = EInvoice([]byte(pdf)); err != nil {
		t.Fatal(err)
	}
	same(t, got, want)
	if _, err := EInvoice([]byte("%PDF-1.7 nothing")); !errors.Is(err, ErrNoBill) {
		t.Fatal(err)
	}
}
