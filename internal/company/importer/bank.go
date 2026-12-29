package importer

import (
	"archive/zip"
	"bytes"
	"fmt"
	"html"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Line of a statement. What went out is negative.
type Line struct {
	Day       string `json:"day"`
	Amount    int64  `json:"amount"`
	Name      string `json:"name,omitempty"`
	Text      string `json:"text,omitempty"`
	IBAN      string `json:"iban,omitempty"`
	Reference string `json:"reference,omitempty"`
	BankID    string `json:"bankId,omitempty"`
}

type Balance struct {
	On     string `json:"on"`
	Amount int64  `json:"amount"`
}

// Statement is what a file says about one account.
type Statement struct {
	Format   string   `json:"format"`
	Account  string   `json:"account,omitempty"` // IBAN or number, without spaces.
	Bank     string   `json:"bank,omitempty"`
	Currency string   `json:"currency,omitempty"`
	Lines    []Line   `json:"lines"`
	Balance  *Balance `json:"balance,omitempty"`
}

const maxUnpacked = 100 << 20

// Statements reads a bank file, also a ZIP of several. A table gives ErrUnknown; see Table.
func Statements(content []byte) ([]Statement, error) {
	if bytes.HasPrefix(content, []byte("PK\x03\x04")) {
		return zipped(content)
	}
	head := string(content[:min(len(content), 4000)])
	text := ""
	if !strings.Contains(head, "<Document") {
		text = Text(content)
		head = text[:min(len(text), 4000)]
	}
	var found []Statement
	var err error
	switch {
	case strings.Contains(head, "<Document") || strings.Contains(head, ":Document"):
		found, err = camt(content)
	case strings.Contains(head, "OFXHEADER") || strings.Contains(strings.ToUpper(head), "<OFX>"):
		found, err = ofx(text)
	case regexp.MustCompile(`(?m)^:20:`).MatchString(head) && strings.Contains(text, ":60"):
		found, err = mt940(text)
	case strings.HasPrefix(strings.TrimSpace(head), "!"):
		found, err = qif(text)
	default:
		return nil, ErrUnknown
	}
	if err != nil {
		return nil, err
	}
	return together(found), nil
}

func zipped(content []byte) ([]Statement, error) {
	pack, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return nil, err
	}
	var all []Statement
	left := int64(maxUnpacked)
	for _, f := range pack.File {
		if f.FileInfo().IsDir() || strings.HasPrefix(f.Name, "__MACOSX") {
			continue
		}
		r, err := f.Open()
		if err != nil {
			return nil, err
		}
		inside, err := io.ReadAll(io.LimitReader(r, left+1))
		r.Close()
		if err != nil {
			return nil, err
		}
		if left -= int64(len(inside)); left < 0 {
			return nil, fmt.Errorf("this file holds more than %d MB", maxUnpacked>>20)
		}
		if bytes.HasPrefix(inside, []byte("PK\x03\x04")) {
			continue
		}
		found, err := Statements(inside)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", f.Name, err)
		}
		all = append(all, found...)
	}
	if len(all) == 0 {
		return nil, ErrUnknown
	}
	return together(all), nil
}

// together joins the days or months of one account, and drops ids that are not unique.
func together(all []Statement) []Statement {
	var joined []Statement
	for _, one := range all {
		at := slices.IndexFunc(joined, func(s Statement) bool { return s.Account == one.Account && s.Currency == one.Currency })
		if at < 0 {
			joined = append(joined, one)
			continue
		}
		s := &joined[at]
		s.Lines = append(s.Lines, one.Lines...)
		if one.Balance != nil && (s.Balance == nil || one.Balance.On >= s.Balance.On) {
			s.Balance = one.Balance
		}
	}
	for i := range joined {
		times := map[string]int{}
		for _, line := range joined[i].Lines {
			times[line.BankID]++
		}
		for n := range joined[i].Lines {
			if line := &joined[i].Lines[n]; times[line.BankID] > 1 {
				line.BankID = ""
			}
		}
		slices.SortStableFunc(joined[i].Lines, func(a, b Line) int { return strings.Compare(a.Day, b.Day) })
	}
	return joined
}

func camt(content []byte) ([]Statement, error) {
	root, err := tree(content)
	if err != nil {
		return nil, fmt.Errorf("this XML file cannot be read: %w", err)
	}
	var all []Statement
	for _, kind := range []string{"Stmt", "Rpt", "Ntfctn"} {
		for _, st := range root.under(kind) {
			s := Statement{Format: "CAMT", Account: strings.ReplaceAll(st.first("Acct/Id/IBAN", "Acct/Id/Othr/Id"), " ", ""), Bank: st.first("Acct/Svcr/FinInstnId/Nm"), Currency: st.first("Acct/Ccy")}
			for _, b := range st.all("Bal") {
				if code := b.first("Tp/CdOrPrtry/Cd"); code != "CLBD" {
					continue
				}
				if s.Currency == "" {
					s.Currency = b.one("Amt").attrs["Ccy"]
				}
				amount, ok := Cents(b.first("Amt"), s.Currency, false)
				on := b.first("Dt/Dt", "Dt/DtTm")
				if !ok || len(on) < 10 {
					continue
				}
				if b.first("CdtDbtInd") == "DBIT" {
					amount = -amount
				}
				if s.Balance == nil || on[:10] >= s.Balance.On {
					s.Balance = &Balance{on[:10], amount}
				}
			}
			for _, entry := range st.all("Ntry") {
				if status := entry.first("Sts", "Sts/Cd"); status == "PDNG" || status == "INFO" {
					continue
				}
				if s.Currency == "" {
					s.Currency = entry.one("Amt").attrs["Ccy"]
				}
				amount, ok := Cents(entry.first("Amt"), s.Currency, false)
				on := entry.first("BookgDt/Dt", "BookgDt/DtTm", "ValDt/Dt", "ValDt/DtTm")
				if !ok || len(on) < 10 {
					return nil, fmt.Errorf("a line has no amount or date: %s", squeeze(entry.first("AddtlNtryInf")))
				}
				out := entry.first("CdtDbtInd") == "DBIT"
				if out {
					amount = -amount
				}
				whole := Line{Day: on[:10], Amount: amount, BankID: entry.first("AcctSvcrRef")}
				details := entry.all("NtryDtls/TxDtls")
				var parts []Line
				var sum int64
				for n, detail := range details {
					one := whole
					who := "Dbtr"
					if out {
						who = "Cdtr"
					}
					one.Name = squeeze(detail.first("RltdPties/"+who+"/Nm", "RltdPties/"+who+"/Pty/Nm", "RltdPties/Ultmt"+who+"/Nm", "RltdPties/Ultmt"+who+"/Pty/Nm"))
					one.IBAN = strings.ReplaceAll(detail.first("RltdPties/"+who+"Acct/Id/IBAN", "RltdPties/"+who+"Acct/Id/Othr/Id"), " ", "")
					var words []string
					for _, u := range detail.all("RmtInf/Ustrd") {
						words = append(words, u.text)
					}
					one.Text = squeeze(strings.Join(words, " "))
					one.Reference = detail.first("RmtInf/Strd/CdtrRefInf/Ref", "Refs/EndToEndId")
					if strings.EqualFold(one.Reference, "NOTPROVIDED") {
						one.Reference = ""
					}
					if len(details) > 1 {
						each, ok := Cents(detail.first("Amt", "AmtDtls/TxAmt/Amt"), s.Currency, false)
						if !ok {
							parts = nil
							break
						}
						if out {
							each = -each
						}
						one.Amount, sum = each, sum+each
						if one.BankID != "" {
							one.BankID += fmt.Sprintf("/%d", n+1)
						}
					}
					parts = append(parts, one)
				}
				if len(parts) == 0 || len(parts) > 1 && sum != amount {
					parts = []Line{whole} // The bank booked it in one sum, and does not say its parts.
				}
				for i := range parts {
					if parts[i].Text == "" {
						parts[i].Text = squeeze(entry.first("AddtlNtryInf"))
					}
				}
				s.Lines = append(s.Lines, parts...)
			}
			all = append(all, s)
		}
	}
	if len(all) == 0 {
		return nil, ErrUnknown
	}
	return all, nil
}

var (
	mtLine    = regexp.MustCompile(`^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?(\d+,\d*)([A-Z][A-Z0-9]{3})?([^\n/]*)(//[^\n]*)?`)
	mtBalance = regexp.MustCompile(`^([CD])(\d{6})([A-Z]{3})(\d+,\d*)`)
	mtTag     = regexp.MustCompile(`(?m)^:(\d{2}[A-Z]?):`)
)

func mt940(text string) ([]Statement, error) {
	var all []Statement
	var s *Statement
	var line *Line
	at := mtTag.FindAllStringSubmatchIndex(text, -1)
	for i, place := range at {
		end := len(text)
		if i+1 < len(at) {
			end = at[i+1][0]
		}
		tag, value := text[place[2]:place[3]], strings.TrimRight(text[place[1]:end], "\n-")
		if tag == "20" {
			all = append(all, Statement{Format: "MT940"})
			s, line = &all[len(all)-1], nil
		}
		if s == nil {
			continue
		}
		switch {
		case tag == "25" || tag == "25P":
			account, _, _ := strings.Cut(strings.TrimSpace(value), "\n")
			if bank, number, both := strings.Cut(account, "/"); both {
				account, s.Bank = number, bank
			}
			s.Account = regexp.MustCompile(`(?:[A-Z]{3})$`).ReplaceAllString(strings.ReplaceAll(account, " ", ""), "") // Some add the currency.
		case strings.HasPrefix(tag, "60"), strings.HasPrefix(tag, "62"):
			m := mtBalance.FindStringSubmatch(value)
			if m == nil {
				return nil, fmt.Errorf("a balance cannot be read: %q", value)
			}
			s.Currency = m[3]
			if tag[0:2] == "62" {
				amount, _ := Cents(m[4], s.Currency, true)
				if m[1] == "D" {
					amount = -amount
				}
				day, ok := Date(m[2], "060102")
				if ok {
					s.Balance = &Balance{day, amount}
				}
			}
		case tag == "61":
			m := mtLine.FindStringSubmatch(value)
			if m == nil {
				return nil, fmt.Errorf("a line cannot be read: %q", value)
			}
			amount, _ := Cents(m[5], s.Currency, true)
			if m[3] == "D" || m[3] == "RC" {
				amount = -amount
			}
			day, ok := Date(m[1], "060102")
			if !ok {
				return nil, fmt.Errorf("a line has no date: %q", value)
			}
			if m[2] != "" { // The day of booking, which may be in the next or the last year.
				value, _ := time.Parse(time.DateOnly, day)
				for _, year := range []int{value.Year(), value.Year() + 1, value.Year() - 1} {
					booked, err := time.Parse("20060102", fmt.Sprintf("%d%s", year, m[2]))
					if apart := booked.Sub(value).Hours() / 24; err == nil && apart > -60 && apart < 60 {
						day = booked.Format(time.DateOnly)
						break
					}
				}
			}
			reference := strings.TrimSpace(m[7])
			if strings.EqualFold(reference, "NONREF") {
				reference = ""
			}
			s.Lines = append(s.Lines, Line{Day: day, Amount: amount, Reference: reference})
			line = &s.Lines[len(s.Lines)-1]
		case tag == "86" && line != nil:
			details(line, value)
			line = nil
		}
	}
	if len(all) == 0 {
		return nil, ErrUnknown
	}
	return all, nil
}

// details reads field 86, which each country fills in its own way.
func details(line *Line, value string) {
	if len(value) > 4 && value[3] == '?' || strings.HasPrefix(value, "?") { // Germany and Austria: 166?00…?20…?32…
		joined := strings.ReplaceAll(value, "\n", "")
		var words, name []string
		first := ""
		for _, part := range strings.Split(joined, "?")[1:] {
			if len(part) < 2 {
				continue
			}
			code, text := part[:2], part[2:]
			switch {
			case code == "00":
				first = text
			case code >= "20" && code <= "29" || code >= "60" && code <= "63":
				if regexp.MustCompile(`^(EREF|KREF|MREF|CRED|DEBT|SVWZ|ABWA|ABWE)\+`).MatchString(text) {
					text = " " + text // The other parts go on in the middle of a word.
				}
				words = append(words, text)
			case code == "31":
				line.IBAN = strings.ReplaceAll(text, " ", "")
			case code == "32" || code == "33":
				name = append(name, text)
			}
		}
		line.Name, line.Text = squeeze(strings.Join(name, "")), squeeze(strings.Join(words, ""))
		if line.Text == "" {
			line.Text = squeeze(first)
		}
		if end := regexp.MustCompile(`EREF\+(\S+)`).FindStringSubmatch(line.Text); end != nil && line.Reference == "" {
			line.Reference = end[1]
		}
		if _, after, there := strings.Cut(line.Text, "SVWZ+"); there {
			line.Text = squeeze(after)
		}
		return
	}
	if strings.Contains(value, "/NAME/") || strings.Contains(value, "/REMI/") { // The Netherlands: /TRTP/…/IBAN/…/NAME/…
		joined := strings.ReplaceAll(value, "\n", "")
		codes := regexp.MustCompile(`/(TRTP|CSID|NAME|MARF|REMI|IBAN|BIC|EREF|ORDP|BENM|ID|CNTP|RTRN|PURP|ULTC|ULTD|SVCL|PREF)/`)
		found := codes.FindAllStringSubmatchIndex(joined, -1)
		for i, at := range found {
			end := len(joined)
			if i+1 < len(found) {
				end = found[i+1][0]
			}
			text := squeeze(strings.Trim(joined[at[1]:end], "/"))
			switch joined[at[2]:at[3]] {
			case "NAME":
				line.Name = text
			case "IBAN":
				line.IBAN = text
			case "REMI":
				line.Text = text
			case "EREF":
				if !strings.EqualFold(text, "NOTPROVIDED") {
					line.Reference = text
				}
			}
		}
		return
	}
	line.Text = squeeze(value)
}

func ofx(text string) ([]Statement, error) {
	value := func(in, tag string) string {
		m := regexp.MustCompile(`(?i)<` + tag + `>([^<\n]*)`).FindStringSubmatch(in)
		if m == nil {
			return ""
		}
		return squeeze(html.UnescapeString(m[1]))
	}
	day := func(text string) string {
		if len(text) < 8 {
			return ""
		}
		on, _ := Date(text[:8], "20060102")
		return on
	}
	var all []Statement
	for _, part := range regexp.MustCompile(`(?i)<(?:CC)?STMTRS>`).Split(text, -1)[1:] {
		s := Statement{Format: "OFX", Account: value(part, "ACCTID"), Bank: value(text, "ORG"), Currency: value(part, "CURDEF")}
		for _, one := range regexp.MustCompile(`(?i)<STMTTRN>`).Split(part, -1)[1:] {
			if end := regexp.MustCompile(`(?i)</STMTTRN>|</BANKTRANLIST>|<LEDGERBAL>`).FindStringIndex(one); end != nil {
				one = one[:end[0]]
			}
			raw := value(one, "TRNAMT")
			amount, ok := Cents(raw, s.Currency, strings.Contains(raw, ","))
			line := Line{Day: day(value(one, "DTPOSTED")), Amount: amount, Name: value(one, "NAME"), Text: value(one, "MEMO"), Reference: value(one, "CHECKNUM"), BankID: value(one, "FITID")}
			if !ok || line.Day == "" {
				return nil, fmt.Errorf("a line has no amount or date: %s", squeeze(one))
			}
			s.Lines = append(s.Lines, line)
		}
		if _, ledger, there := strings.Cut(strings.ToUpper(part), "<LEDGERBAL>"); there {
			raw := value(ledger, "BALAMT")
			if amount, ok := Cents(raw, s.Currency, strings.Contains(raw, ",")); ok && day(value(ledger, "DTASOF")) != "" {
				s.Balance = &Balance{day(value(ledger, "DTASOF")), amount}
			}
		}
		all = append(all, s)
	}
	if len(all) == 0 {
		return nil, ErrUnknown
	}
	return all, nil
}

func qif(text string) ([]Statement, error) {
	s := Statement{Format: "QIF"}
	type raw struct{ day, amount, name, text, number string }
	var all []raw
	var one raw
	reading := false
	for _, row := range strings.Split(text, "\n") {
		row = strings.TrimSpace(row)
		if row == "" {
			continue
		}
		if row[0] == '!' {
			reading = regexp.MustCompile(`(?i)^!Type:(Bank|Cash|CCard|Oth)`).MatchString(row)
			continue
		}
		if !reading {
			continue
		}
		switch value := strings.TrimSpace(row[1:]); row[0] {
		case 'D':
			one.day = strings.ReplaceAll(strings.ReplaceAll(value, "'", "/"), " ", "")
		case 'T', 'U':
			one.amount = value
		case 'P':
			one.name = value
		case 'M':
			one.text = value
		case 'N':
			one.number = value
		case '^':
			all, one = append(all, one), raw{}
		}
	}
	var days, amounts []string
	for _, one := range all {
		days, amounts = append(days, one.day), append(amounts, one.amount)
	}
	form, _ := Dates(days)
	if form == "" {
		return nil, ErrUnknown
	}
	for _, one := range all {
		day, _ := Date(one.day, form)
		amount, ok := Cents(one.amount, "", commas(amounts))
		if !ok || day == "" {
			return nil, fmt.Errorf("a line has no amount or date: %s", one.name)
		}
		s.Lines = append(s.Lines, Line{Day: day, Amount: amount, Name: one.name, Text: one.text, Reference: one.number})
	}
	return []Statement{s}, nil
}
