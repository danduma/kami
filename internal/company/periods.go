package company

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/shared"
)

// closedUntil is the last month that is closed, or "". Everything before it is closed too.
func closedUntil(ctx context.Context, tx *shared.Tx) (string, error) {
	all, err := tx.All(ctx, "periods", map[string]any{"state": "closed"})
	if err != nil {
		return "", err
	}
	last := ""
	for _, r := range all {
		var is struct{ Month string }
		if err := r.Read(&is); err != nil {
			return "", err
		}
		last = max(last, is.Month)
	}
	return last, nil
}

func (s *Service) monthIsOpen(ctx context.Context, tx *shared.Tx, day string) error {
	closed, err := closedUntil(ctx, tx)
	if err != nil {
		return err
	}
	if len(day) >= 7 && day[:7] <= closed {
		return shared.Refuse("%s is in a closed month. Open it with period.open, or use a later date", day)
	}
	return nil
}

func month(text string) (first, last string, err error) {
	on, err := time.Parse("2006-01", text)
	if err != nil {
		return "", "", shared.Refuse("%q is no month such as 2026-12", text)
	}
	return on.Format(time.DateOnly), on.AddDate(0, 1, -1).Format(time.DateOnly), nil
}

type periodInput struct {
	Month    string `json:"month"`
	Reason   string `json:"reason"`
	Balances []struct {
		Account string `json:"account"`
		Amount  int64  `json:"amount"`
	} `json:"balances"`
}

// Standing is how an account stands at the end of a month.
type Standing struct {
	Account    string  `json:"account"`
	Name       string  `json:"name"`
	Books      Amount  `json:"books"`
	Bank       *Amount `json:"bank,omitempty"`
	Difference *Amount `json:"difference,omitempty"`
}

// Checked is what a month still needs before it is closed.
type Checked struct {
	Month     string     `json:"month"`
	Closed    bool       `json:"closed"`
	Balances  []Standing `json:"balances"`
	Questions int        `json:"questions"`
	// Missing are lines whose category needs a receipt.
	Missing []Question `json:"missingReceipts"`
	Unsure  []string   `json:"unsureBills,omitempty"`
	Drafts  int        `json:"drafts,omitempty"`
	// Stops says in words why it does not close without a reason.
	Stops []string `json:"stops,omitempty"`
}

func (s *Service) periodCommands() []shared.Command {
	closing := command("period.close", "Closes a month and everything before it: the books have to equal the bank. If something is left it stays open and says what. With a reason it closes all the same. balances says what the bank had at the end of the month, where no statement did.",
		`{"month":"2026-12","reason":"","balances":[{"account":"id","amount":523000}]}`, false, s.closePeriod)
	closing.Ask = asks(func(ctx context.Context, tx *shared.Tx, in periodInput) (string, string, error) {
		checked, err := s.checkPeriod(ctx, tx, in)
		if err != nil || len(checked.Stops) > 0 && in.Reason == "" {
			return "", "", err // It stays open.
		}
		lines := []string{}
		for _, b := range checked.Balances {
			lines = append(lines, b.Name+": "+b.Books.String())
		}
		lines = append(lines, checked.Stops...)
		if in.Reason != "" {
			lines = append(lines, "Reason: "+in.Reason)
		}
		return "Close " + in.Month + "?", strings.Join(lines, "\n"), nil
	})
	opening := command("period.open", "Opens a closed month again, and those after it.", `{"month":"2026-12","reason":"The car was missing"}`, false, s.openPeriod)
	opening.Ask = asks(func(_ context.Context, _ *shared.Tx, in periodInput) (string, string, error) {
		return "Open " + in.Month + " again?", in.Reason, nil
	})
	return []shared.Command{
		command("period.check", "What a month still needs before it can be closed: questions, receipts, differences to the bank.", `{"month":"2026-12"}`, true, func(ctx context.Context, tx *shared.Tx, in periodInput) (any, error) {
			return s.checkPeriod(ctx, tx, in)
		}),
		closing, opening,
		{Name: "period.folder", About: "Makes the folder of a month for the accountant: all bank lines and papers as tables, the receipts and invoices, and a summary, in one ZIP file.", Input: `{"month":"2026-12"}`, Work: func(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
			var in struct{ Month string }
			if err := shared.Decode(raw, &in); err != nil {
				return nil, err
			}
			return s.folder(ctx, d, author, in.Month)
		}},
	}
}

func (s *Service) checkPeriod(ctx context.Context, tx *shared.Tx, in periodInput) (Checked, error) {
	done := Checked{Month: in.Month, Balances: []Standing{}, Missing: []Question{}}
	first, last, err := month(in.Month)
	if err != nil {
		return done, err
	}
	if first > s.today() {
		return done, shared.Refuse("%s is still to come", in.Month)
	}
	closed, err := closedUntil(ctx, tx)
	if err != nil {
		return done, err
	}
	done.Closed = in.Month <= closed
	if last >= s.today() {
		done.Stops = append(done.Stops, "The month is not over yet")
	}
	accounts, err := tx.All(ctx, "accounts", nil)
	if err != nil {
		return done, err
	}
	for _, r := range accounts {
		var a Account
		if err := r.Read(&a); err != nil {
			return done, err
		}
		a.ID = r.ID
		if a.Private || a.Archived || a.OpenedOn > last {
			continue
		}
		books, err := s.booked(ctx, tx, a, last)
		if err != nil {
			return done, err
		}
		is := Standing{Account: a.ID, Name: a.Name, Books: Amount{books, a.Currency}}
		at := slices.IndexFunc(in.Balances, func(b struct {
			Account string `json:"account"`
			Amount  int64  `json:"amount"`
		}) bool {
			return b.Account == a.ID
		})
		switch {
		case at >= 0:
			is.Bank = &Amount{in.Balances[at].Amount, a.Currency}
		case a.Balance != nil && a.BalanceOn >= last:
			// The bank said it on a later day. The lines between are taken off again.
			later, err := s.booked(ctx, tx, a, a.BalanceOn)
			if err != nil {
				return done, err
			}
			is.Bank = &Amount{a.Balance.Amount - (later - books), a.Currency}
		case a.Kind != "cash":
			done.Stops = append(done.Stops, "Nobody has said the balance of "+a.Name+" at the end of the month")
		}
		if is.Bank != nil && is.Bank.Amount != books {
			is.Difference = &Amount{is.Bank.Amount - books, a.Currency}
			done.Stops = append(done.Stops, fmt.Sprintf("%s: the bank has %s, the books have %s", a.Name, is.Bank, is.Books))
		}
		done.Balances = append(done.Balances, is)
	}
	slices.SortFunc(done.Balances, func(a, b Standing) int { return strings.Compare(a.Name, b.Name) })
	lines, err := movements(ctx, tx, map[string]any{"month": map[string]any{"lte": in.Month, "gt": closed}})
	if err != nil {
		return done, err
	}
	needs, err := s.categories(ctx, tx)
	if err != nil {
		return done, err
	}
	for _, m := range lines {
		switch {
		case m.State == "question":
			done.Questions++
		case m.State == "clear" && needs[m.Category].Receipt && m.Receipt == nil && !m.NoReceipt && !s.hasPaper(ctx, tx, m):
			done.Missing = append(done.Missing, Question{ID: m.ID, Day: m.Day, Amount: m.Amount, Name: m.Name, Text: m.Text})
		}
	}
	papers, err := tx.All(ctx, "papers", map[string]any{"issued": map[string]any{"lte": last, "gte": first}})
	if err != nil {
		return done, err
	}
	for _, r := range papers {
		var p Paper
		if err := r.Read(&p); err != nil {
			return done, err
		}
		if p.Unsure {
			done.Unsure = append(done.Unsure, r.ID)
		}
	}
	if done.Questions > 0 {
		done.Stops = append(done.Stops, plural(done.Questions, "bank line still asks something", "bank lines still ask something"))
	}
	if n := len(done.Missing); n > 0 {
		done.Stops = append(done.Stops, plural(n, "receipt is missing", "receipts are missing"))
	}
	if n := len(done.Unsure); n > 0 {
		done.Stops = append(done.Stops, plural(n, "bill was read from a picture and nobody has checked it", "bills were read from pictures and nobody has checked them"))
	}
	return done, nil
}

func plural(n int, one, more string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + more
}

// hasPaper says whether a paper that a line pays has a file, or is the business's own.
func (s *Service) hasPaper(ctx context.Context, tx *shared.Tx, m Movement) bool {
	for _, match := range m.Matches {
		if p, err := paper(ctx, tx, match.Paper); err != nil || !ours(p.Kind) && p.File == nil && len(p.Files) == 0 {
			return false
		}
	}
	return len(m.Matches) > 0
}

func (s *Service) closePeriod(ctx context.Context, tx *shared.Tx, in periodInput) (any, error) {
	checked, err := s.checkPeriod(ctx, tx, in)
	if err != nil || checked.Closed || len(checked.Stops) > 0 && strings.TrimSpace(in.Reason) == "" {
		return checked, err
	}
	by := "The owner"
	if tx.Author().Kind != "owner" {
		by = cmp.Or(tx.Author().Name, "Kami")
	}
	balances := []map[string]any{}
	set := map[string]any{"month": in.Month, "state": "closed", "reason": orNil(in.Reason), "closedAt": s.now().Format(time.RFC3339), "closedBy": by, "difference": nil}
	for _, b := range checked.Balances {
		balances = append(balances, map[string]any{"account": b.Account, "name": b.Name, "amount": b.Books})
		if b.Difference != nil && set["difference"] == nil {
			set["difference"] = b.Difference
		}
	}
	set["balances"] = balances
	checked.Closed = true
	if _, err = tx.Put(ctx, "periods", in.Month, set); err != nil {
		return checked, err
	}
	return checked, s.fixLedger(ctx, tx)
}

func (s *Service) openPeriod(ctx context.Context, tx *shared.Tx, in periodInput) (any, error) {
	if _, _, err := month(in.Month); err != nil {
		return nil, err
	}
	all, err := tx.All(ctx, "periods", map[string]any{"state": "closed", "month": map[string]any{"gte": in.Month}})
	if err != nil {
		return nil, err
	}
	opened := []string{}
	for _, r := range all {
		if _, err := tx.Put(ctx, "periods", r.ID, map[string]any{"state": "open", "reason": orNil(in.Reason), "booked": nil}); err != nil {
			return nil, err
		}
		opened = append(opened, r.ID)
	}
	slices.Sort(opened)
	before, err := closedUntil(ctx, tx)
	return map[string]any{"opened": opened, "closedUntil": before}, err
}

// safe keeps a text of a stranger from being a formula in a table.
func safe(text string) string {
	if text != "" && strings.ContainsRune("=+-@\t\r", rune(text[0])) {
		return "'" + text
	}
	return text
}

// table writes a CSV file that Excel and LibreOffice open with a double click.
func table(comma bool, rows [][]string) ([]byte, error) {
	var out bytes.Buffer
	out.WriteString("\ufeff")
	w := csv.NewWriter(&out)
	if comma {
		w.Comma = ';'
	}
	w.UseCRLF = true
	err := w.WriteAll(rows)
	return out.Bytes(), err
}

// decimalComma are the languages that write 1,50.
func decimalComma(language string) bool {
	return !slices.Contains([]string{"en", "zh", "ja", "ko"}, strings.ToLower(strings.SplitN(cmp.Or(language, "en"), "-", 2)[0]))
}

func (s *Service) folder(ctx context.Context, d *shared.Database, author shared.Author, wanted string) (any, error) {
	first, last, err := month(wanted)
	if err != nil {
		return nil, err
	}
	var b Business
	var checked Checked
	var lines []Movement
	var papers []Paper
	var profit, tax any
	categories, accounts := map[string]category{}, map[string]string{}
	// Read in one go, so that the tables fit together.
	err = d.Update(ctx, author, func(tx *shared.Tx) error {
		var err error
		if b, err = business(ctx, tx); err != nil {
			return err
		}
		if checked, err = s.checkPeriod(ctx, tx, periodInput{Month: wanted}); err != nil {
			return err
		}
		if lines, err = movements(ctx, tx, map[string]any{"month": wanted}); err != nil {
			return err
		}
		if categories, err = s.categories(ctx, tx); err != nil {
			return err
		}
		records, err := tx.All(ctx, "accounts", nil)
		if err != nil {
			return err
		}
		for _, r := range records {
			var a Account
			if err := r.Read(&a); err != nil {
				return err
			}
			accounts[r.ID] = a.Name
			if a.Private {
				lines = slices.DeleteFunc(lines, func(m Movement) bool { return m.Account == r.ID })
			}
		}
		wantedPapers := map[string]bool{}
		for _, m := range lines {
			for _, match := range m.Matches {
				wantedPapers[match.Paper] = true
			}
		}
		if records, err = tx.All(ctx, "papers", map[string]any{"issued": map[string]any{"set": true}}); err != nil {
			return err
		}
		for _, r := range records {
			p := Paper{}
			if err := r.Read(&p); err != nil {
				return err
			}
			p.ID = r.ID
			if slices.Contains([]string{"invoice", "credit", "bill", "receipt"}, p.Kind) && (p.Issued >= first && p.Issued <= last || wantedPapers[r.ID]) {
				papers = append(papers, p)
			}
		}
		slices.SortFunc(papers, func(a, b Paper) int {
			return cmp.Or(strings.Compare(a.Issued, b.Issued), strings.Compare(a.Number, b.Number), strings.Compare(a.ID, b.ID))
		})
		if profit, err = s.report(ctx, tx, reportInput{Name: "profit", From: first, To: last}); err != nil {
			return err
		}
		tax, err = s.report(ctx, tx, reportInput{Name: "tax", From: first, To: last})
		return err
	})
	if err != nil {
		return nil, err
	}
	comma := decimalComma(b.Language)
	money := func(a *Amount) string {
		if a == nil {
			return ""
		}
		text := strings.TrimSuffix(a.String(), " "+a.Currency)
		if comma {
			text = strings.Replace(text, ".", ",", 1)
		}
		return text
	}
	var out bytes.Buffer
	pack := zip.NewWriter(&out)
	add := func(name string, content []byte) error {
		w, err := pack.Create(name)
		if err == nil {
			_, err = w.Write(content)
		}
		return err
	}
	used := map[string]bool{}
	attach := func(folder, name string, file *shared.File) (string, error) {
		if file == nil {
			return "", nil
		}
		content, is, err := d.ReadFile(ctx, file.File)
		if err != nil {
			return "", nil // It is named as missing in the table.
		}
		name = strings.Map(func(r rune) rune {
			if strings.ContainsRune(`/\:*?"<>|`, r) || r < 32 {
				return '-'
			}
			return r
		}, strings.TrimSpace(name)) + strings.ToLower(filepath.Ext(cmp.Or(file.Name, is.Name)))
		path := folder + "/" + name
		for n := 2; used[path]; n++ {
			path = fmt.Sprintf("%s/%d %s", folder, n, name)
		}
		used[path] = true
		return path, add(path, content)
	}
	numbers, paperRows := map[string]string{}, [][]string{{"Date", "Kind", "Number", "Party", "Tax number", "Net", "Tax", "Total", "Currency", "Rates", "Category", "Account number", "State", "Paid on", "File"}}
	for _, p := range papers {
		numbers[p.ID] = cmp.Or(p.Number, p.Title, p.PartyName)
		file := p.File
		if ours(p.Kind) && file == nil {
			if made, err := s.Files(ctx, d, p.ID); err == nil {
				file = made.File
			}
		}
		if file == nil && len(p.Files) > 0 {
			file = &p.Files[0]
		}
		folder := "Bills"
		if ours(p.Kind) {
			folder = "Invoices"
		}
		path, err := attach(folder, strings.Join([]string{p.Issued, p.PartyName, p.Number}, " "), file)
		if err != nil {
			return nil, err
		}
		var rates []string
		for _, t := range p.Taxes {
			rates = append(rates, fmt.Sprintf("%v%%: %s", t.Rate, money(&t.Amount)))
		}
		taxID := ""
		if p.Buyer != nil {
			taxID = p.Buyer.TaxID
		}
		c := categories[p.Category]
		paperRows = append(paperRows, []string{p.Issued, p.Kind, safe(p.Number), safe(p.PartyName), safe(taxID), money(p.Net), money(p.Tax), money(p.Gross), p.Currency, strings.Join(rates, " · "), safe(c.Name), safe(c.Number), p.State, p.PaidOn, path})
	}
	rows := [][]string{{"Date", "Account", "Amount", "Currency", "Rate", "From or to", "Text", "Category", "Account number", "Papers", "Receipt", "State", "Note"}}
	for _, m := range lines {
		path, err := attach("Receipts", strings.Join([]string{m.Day, m.Name}, " "), m.Receipt)
		if err != nil {
			return nil, err
		}
		var pays []string
		for _, match := range m.Matches {
			pays = append(pays, numbers[match.Paper])
		}
		rate := ""
		if m.Rate != 0 {
			rate = strconv.FormatFloat(m.Rate, 'f', -1, 64)
			if comma {
				rate = strings.Replace(rate, ".", ",", 1)
			}
		}
		c := categories[m.Category]
		rows = append(rows, []string{m.Day, safe(accounts[m.Account]), money(&m.Amount), m.Amount.Currency, rate, safe(m.Name), safe(m.Text), safe(c.Name), safe(c.Number), safe(strings.Join(pays, " · ")), path, m.State, safe(m.Note)})
	}
	for name, all := range map[string][][]string{"Bank lines.csv": rows, "Papers.csv": paperRows} {
		content, err := table(comma, all)
		if err == nil {
			err = add(name, content)
		}
		if err != nil {
			return nil, err
		}
	}
	if err := add("Summary.txt", []byte(summary(b, checked, profit.(Profit), tax.(Taxes)))); err != nil {
		return nil, err
	}
	if err := pack.Close(); err != nil {
		return nil, err
	}
	file, err := d.SaveFile(ctx, strings.TrimSpace(cmp.Or(b.Name, "Books")+" "+wanted)+".zip", "application/zip", io.Reader(&out))
	if err != nil {
		return nil, err
	}
	err = d.Update(ctx, author, func(tx *shared.Tx) error {
		set := map[string]any{"month": wanted, "folder": file}
		if _, err := tx.Get(ctx, "periods", wanted); err != nil {
			set["state"] = "open"
		}
		_, err := tx.Put(ctx, "periods", wanted, set)
		return err
	})
	return map[string]any{"file": file, "lines": len(lines), "papers": len(papers), "closed": checked.Closed, "stops": checked.Stops}, err
}

func summary(b Business, checked Checked, profit Profit, tax Taxes) string {
	var out strings.Builder
	line := func(format string, args ...any) { fmt.Fprintf(&out, format+"\r\n", args...) }
	line("%s, %s", cmp.Or(b.LegalName, b.Name), checked.Month)
	if checked.Closed {
		line("This month is closed.")
	} else {
		line("This month is not closed yet.")
	}
	for _, stop := range checked.Stops {
		line("- %s", stop)
	}
	line("")
	line("Balances at the end of the month")
	for _, a := range checked.Balances {
		line("  %s: %s", a.Name, a.Books)
	}
	for _, currency := range slices.Sorted(maps.Keys(profit.Currencies)) {
		is := profit.Currencies[currency]
		line("")
		line("Money in and out, without tax, by the day of payment")
		for _, c := range is.Categories {
			line("  %s: %s", cmp.Or(c.Name, "Not sorted yet"), c.Net)
		}
		line("  Result: %s", is.Profit)
	}
	for _, t := range tax.Rates {
		line("")
		line("Tax at %v%%, by the day of payment: collected %s, paid %s", t.Rate, t.Collected, t.Paid)
	}
	line("")
	line("These are the books of the business as it keeps them. They are no tax return.")
	return out.String()
}
