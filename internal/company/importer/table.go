package importer

import (
	"encoding/csv"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// Sheet is a CSV file with its headings.
type Sheet struct {
	Headings []string   `json:"headings"`
	Rows     [][]string `json:"-"`
}

// Columns says which column is what, by its heading. A bank with two columns for the amount
// has In and Out instead of Amount. A column Sign has a word such as "Soll" for what went out.
type Columns struct {
	Day       string   `json:"day,omitempty"`
	DayForm   string   `json:"dayForm,omitempty"`
	Amount    string   `json:"amount,omitempty"`
	In        string   `json:"in,omitempty"`
	Out       string   `json:"out,omitempty"`
	Sign      string   `json:"sign,omitempty"`
	OutWord   string   `json:"outWord,omitempty"`
	Name      string   `json:"name,omitempty"`
	Text      []string `json:"text,omitempty"`
	IBAN      string   `json:"iban,omitempty"`
	Reference string   `json:"reference,omitempty"`
	BankID    string   `json:"bankId,omitempty"`
	Currency  string   `json:"currency,omitempty"`
	Balance   string   `json:"balance,omitempty"`
}

// Table reads a CSV file. Rows above the headings, such as the name of the bank, are left out.
func Table(content []byte) (Sheet, error) {
	text := Text(content)
	if strings.Contains(text[:min(len(text), 2000)], "\x00") {
		return Sheet{}, ErrUnknown
	}
	var best [][]string
	width := 0
	for _, mark := range []rune{';', ',', '\t', '|'} {
		r := csv.NewReader(strings.NewReader(text))
		r.Comma, r.LazyQuotes, r.FieldsPerRecord, r.TrimLeadingSpace = mark, true, -1, mark != '\t'
		rows, err := r.ReadAll()
		if err != nil {
			continue
		}
		counts := map[int]int{}
		for _, row := range rows {
			counts[len(row)]++
		}
		common := 0
		for n, times := range counts {
			if n > 1 && (times > counts[common] || times == counts[common] && n > common) {
				common = n
			}
		}
		if common > 1 && counts[common]*common > width*max(1, len(best)) {
			best, width = rows, common
		}
	}
	for i, row := range best {
		filled := 0
		for _, cell := range row {
			if cell = strings.TrimSpace(cell); cell != "" && !strings.ContainsAny(cell[:1], "0123456789-+") {
				filled++
			}
		}
		if len(row) < width-1 || filled*2 < width || filled < 2 {
			continue
		}
		sheet := Sheet{}
		seen := map[string]int{}
		for n, cell := range row {
			name := squeeze(cell)
			if name == "" {
				name = fmt.Sprintf("Column %d", n+1)
			}
			if seen[name]++; seen[name] > 1 {
				name = fmt.Sprintf("%s (%d)", name, seen[name])
			}
			sheet.Headings = append(sheet.Headings, name)
		}
		for _, row := range best[i+1:] {
			if strings.TrimSpace(strings.Join(row, "")) != "" {
				sheet.Rows = append(sheet.Rows, row)
			}
		}
		if len(sheet.Rows) == 0 {
			break
		}
		return sheet, nil
	}
	return Sheet{}, errors.New("no table with headings was found in this file")
}

func (s Sheet) column(name string) []string {
	at := slices.Index(s.Headings, name)
	if at < 0 || name == "" {
		return nil
	}
	values := make([]string, len(s.Rows))
	for i, row := range s.Rows {
		if at < len(row) {
			values[i] = strings.TrimSpace(row[at])
		}
	}
	return values
}

// headings of banks and address books in the languages of Kami, from the most to the least exact.
var known = map[string][]string{
	"day": {"buchungstag", "buchungsdatum", "booking date", "date de comptabilisation", "date comptable", "fecha operación", "fecha contable", "data contabile", "data movimento", "data do lançamento", "transaction date", "completed date", "posting date", "date operation", "date opération", "started date", "datum", "date", "fecha", "data", "日付", "取引日",
		"交易日期", "日期", "거래일", "거래일시", "valuta", "value date"},
	"amount": {"betrag", "betrag (eur)", "betrag (€)", "umsatz", "amount", "amount (eur)", "montant", "importe", "importo", "valor", "bedrag", "金额", "金額", "交易金额", "거래금액", "net", "net amount"},
	"in":     {"haben", "gutschrift", "credit", "crédit", "paid in", "money in", "deposit", "deposits", "abono", "haber", "accrediti", "entrate", "crédito", "お預り金額", "入金", "入金額", "收入", "入金金额", "입금", "입금액"},
	"out":    {"soll", "belastung", "lastschrift", "debit", "débit", "paid out", "money out", "withdrawal", "withdrawals", "cargo", "debe", "addebiti", "uscite", "débito", "お支払金額", "出金", "出金額", "支出", "출금", "출금액"},
	"sign":   {"soll/haben", "s/h", "af bij", "debit/credit", "credit/debit", "cr/dr", "umsatzart soll/haben", "收/支"},
	"name": {"name zahlungsbeteiligter", "beguenstigter/zahlungspflichtiger", "begünstigter/zahlungspflichtiger", "auftraggeber/empfänger", "auftraggeber / begünstigter", "zahlungsempfänger*in", "zahlungsempfänger", "payee", "counterparty", "naam / omschrijving", "tegenpartij", "partner name", "contrepartie", "bénéficiaire", "beneficiario", "counterparty name", "empfänger", "name",
		"nome", "nom", "merchant", "对方户名", "交易对方", "取引先", "거래처", "보낸분/받는분"},
	"text": {"verwendungszweck", "buchungstext", "payment reference", "description", "beschreibung", "libellé", "libelle", "concepto", "descripción", "descrizione", "causale", "descrição", "histórico", "mededelingen", "memo", "details", "narrative", "摘要", "適用", "お取り扱い内容", "备注", "적요", "내용"},
	"iban": {"iban", "iban zahlungsbeteiligter", "kontonummer/iban", "tegenrekening", "account number", "partner iban", "iban des beneficiario", "对方账号"}, "reference": {"kundenreferenz", "kundenreferenz (end-to-end)", "reference", "référence", "referencia", "referenz"},
	"bankId": {"transaction id", "transaktions-id", "id", "source_id", "transactie id", "交易流水号", "交易号"}, "currency": {"währung", "waehrung", "currency", "devise", "moneda", "divisa", "valuta code", "币种", "通貨"},
	"balance": {"saldo", "saldo nach buchung", "balance", "solde", "残高", "差引残高", "余额", "账户余额", "잔액", "거래후잔액"},
}

// Values of a column.
func (s Sheet) Values(name string) []string { return s.column(name) }

func (s Sheet) guess(what string, taken map[string]bool) string {
	for _, exact := range []bool{true, false} {
		for _, word := range known[what] {
			for _, heading := range s.Headings {
				is := strings.ToLower(strings.TrimSpace(heading))
				if !taken[heading] && (is == word || !exact && len(word) > 3 && strings.HasPrefix(is, word)) {
					taken[heading] = true
					return heading
				}
			}
		}
	}
	return ""
}

// Guess proposes what the columns of a statement are. What it does not find stays empty.
func (s Sheet) Guess() Columns {
	taken := map[string]bool{}
	c := Columns{Sign: s.guess("sign", taken), Day: s.guess("day", taken), Amount: s.guess("amount", taken)}
	if c.Amount == "" {
		c.In, c.Out = s.guess("in", taken), s.guess("out", taken)
	}
	c.Balance, c.Currency, c.BankID, c.IBAN, c.Name, c.Reference = s.guess("balance", taken), s.guess("currency", taken), s.guess("bankId", taken), s.guess("iban", taken), s.guess("name", taken), s.guess("reference", taken)
	for range 2 {
		if text := s.guess("text", taken); text != "" {
			c.Text = append(c.Text, text)
		}
	}
	c.DayForm, _ = Dates(s.column(c.Day))
	if c.Sign != "" {
		for _, v := range s.column(c.Sign) {
			if slices.Contains([]string{"s", "soll", "af", "d", "dr", "debit", "支出", "出"}, strings.ToLower(v)) {
				c.OutWord = v
				break
			}
		}
	}
	return c
}

// Statement makes a statement of the table. The balance is that of the newest row.
func (s Sheet) Statement(c Columns, currency string) (Statement, error) {
	st := Statement{Format: "CSV", Currency: currency}
	for _, name := range append([]string{c.Day, c.Amount, c.In, c.Out, c.Sign, c.Name, c.IBAN, c.Reference, c.BankID, c.Currency, c.Balance}, c.Text...) {
		if name != "" && !slices.Contains(s.Headings, name) {
			return st, fmt.Errorf("there is no column %q. There are %s", name, strings.Join(s.Headings, ", "))
		}
	}
	if c.Day == "" || c.Amount == "" && c.In == "" && c.Out == "" {
		return st, errors.New("say which column has the date and which the amount")
	}
	if c.DayForm == "" {
		if c.DayForm, _ = Dates(s.column(c.Day)); c.DayForm == "" {
			return st, fmt.Errorf("the dates in %q cannot be read. Give dayForm, written as the 2nd of January 2006, such as 02.01.2006", c.Day)
		}
	}
	comma := commas(slices.Concat(s.column(c.Amount), s.column(c.In), s.column(c.Out)))
	cell := func(row []string, name string) string {
		if at := slices.Index(s.Headings, name); name != "" && at >= 0 && at < len(row) {
			return strings.TrimSpace(row[at])
		}
		return ""
	}
	type standing struct {
		day    string
		amount int64
	}
	var balances []standing
	left := 0
	for n, row := range s.Rows {
		day, ok := Date(cell(row, c.Day), c.DayForm)
		if !ok {
			if left++; left > max(3, len(s.Rows)/10) {
				return st, fmt.Errorf("row %d has no date like %s: %q", n+1, c.DayForm, cell(row, c.Day))
			}
			continue // A sum at the end, or a line that is not booked yet.
		}
		in := cell(row, c.Currency)
		if st.Currency == "" {
			st.Currency = strings.ToUpper(in)
		} else if in != "" && len(in) == 3 && !strings.EqualFold(in, st.Currency) {
			return st, fmt.Errorf("row %d is in %s and the account in %s. Import each currency into its own account", n+1, in, st.Currency)
		}
		var amount int64
		if c.Amount != "" {
			amount, ok = Cents(cell(row, c.Amount), st.Currency, comma)
			if c.OutWord != "" && strings.EqualFold(cell(row, c.Sign), c.OutWord) && amount > 0 {
				amount = -amount
			}
		} else {
			plus, some := Cents(cell(row, c.In), st.Currency, comma)
			minus, other := Cents(cell(row, c.Out), st.Currency, comma)
			amount, ok = max(plus, -plus)-max(minus, -minus), some || other
		}
		if !ok {
			return st, fmt.Errorf("row %d has no amount", n+1)
		}
		line := Line{Day: day, Amount: amount, Name: squeeze(cell(row, c.Name)), IBAN: strings.ReplaceAll(cell(row, c.IBAN), " ", ""), Reference: cell(row, c.Reference), BankID: cell(row, c.BankID)}
		var words []string
		for _, name := range c.Text {
			words = append(words, cell(row, name))
		}
		line.Text = squeeze(words...)
		st.Lines = append(st.Lines, line)
		if amount, ok := Cents(cell(row, c.Balance), st.Currency, comma); ok && cell(row, c.Balance) != "" {
			balances = append(balances, standing{day, amount})
		}
	}
	if n := len(balances); n > 0 && n == len(st.Lines) { // The newest row is the first or the last one.
		newest := balances[n-1]
		if balances[0].day > newest.day {
			newest = balances[0]
		} else if balances[0].day == newest.day && n > 1 && balances[1].amount+st.Lines[0].Amount == balances[0].amount {
			newest = balances[0]
		}
		st.Balance = &Balance{newest.day, newest.amount}
	}
	return together([]Statement{st})[0], nil
}
