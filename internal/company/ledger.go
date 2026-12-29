package company

import (
	"cmp"
	"context"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/shared"
)

// The ledger is made of what is in the books already: papers, bank lines and the balances at the
// start. Nobody writes debit and credit. As long as a month is open its entries follow the books.
// With the end of a month they stay, and what changes later becomes a correction in the first
// month that is open. So the ledger always adds up to the books, and never changes behind an
// accountant's back.

// EntryLine is one side of an entry. Above 0 is debit, below 0 credit.
type EntryLine struct {
	Account string `json:"account"`
	Amount  Amount `json:"amount"`
	Paper   string `json:"paper,omitempty"` // What a customer or a supplier still owes belongs to it.
}

// Entry is something that happened, on two or more accounts that add up to zero.
type Entry struct {
	ID     string      `json:"-"`
	Day    string      `json:"day"`
	Month  string      `json:"month"`
	Text   string      `json:"text"`
	Source string      `json:"source"`
	Lines  []EntryLine `json:"lines"`
}

// Lacking is something that is in no entry yet, and why.
type Lacking struct {
	Kind   string `json:"kind"` // paper, movement or account
	ID     string `json:"id"`
	Text   string `json:"text"`
	Amount Amount `json:"amount"`
	Needs  string `json:"needs"`
}

const byHand = "hand"

// ledger is all of it at one moment.
type ledger struct {
	currency string
	chart    *chart
	entries  []Entry // By day.
	lacking  []Lacking
	closed   string // The last month that is closed.
	from     int    // The first month of the business year.
}

func (l *ledger) amount(cents int64) Amount { return Amount{cents, l.currency} }

// ruled refuses what needs a ledger where there is none.
func ruled(b Business) error {
	if b.Chart == "" {
		return shared.Refuse("this business keeps a cash book. ledger.start makes a full ledger of it")
	}
	return nil
}

func (s *Service) ledger(ctx context.Context, tx *shared.Tx) (*ledger, error) {
	b, err := business(ctx, tx)
	if err != nil {
		return nil, err
	}
	if err := ruled(b); err != nil {
		return nil, err
	}
	l := &ledger{currency: strings.ToUpper(b.Currency), from: min(max(b.YearStarts, 1), 12)}
	if l.chart, err = s.chart(ctx, tx, b); err != nil {
		return nil, err
	}
	if l.closed, err = closedUntil(ctx, tx); err != nil {
		return nil, err
	}
	want, err := l.write(ctx, tx, b)
	if err != nil {
		return nil, err
	}
	kept, booked, err := l.kept(ctx, tx)
	if err != nil {
		return nil, err
	}
	l.join(want, kept, booked)
	return l, nil
}

// kept are the entries that stay: those of closed months, and those by hand.
func (l *ledger) kept(ctx context.Context, tx *shared.Tx) ([]Entry, string, error) {
	months, err := tx.All(ctx, "periods", map[string]any{"state": "closed"})
	if err != nil {
		return nil, "", err
	}
	booked := "" // A closed month closes all before it.
	for _, r := range months {
		var is struct {
			Month  string `json:"month"`
			Booked bool   `json:"booked"`
		}
		if err := r.Read(&is); err != nil {
			return nil, "", err
		}
		if is.Booked {
			booked = max(booked, is.Month)
		}
	}
	records, err := tx.All(ctx, "entries", nil)
	if err != nil {
		return nil, "", err
	}
	var all []Entry
	for _, r := range records {
		e := Entry{}
		if err := r.Read(&e); err != nil {
			return nil, "", err
		}
		if e.ID = r.ID; e.Month <= booked || e.Source == byHand {
			all = append(all, e)
		}
	}
	return all, booked, nil
}

// join puts what the books say today to what was fixed before.
func (l *ledger) join(want, kept []Entry, booked string) {
	type key struct{ account, paper string }
	fixed := map[string]map[key]int64{}
	for _, e := range kept {
		if e.Source == byHand {
			continue
		}
		if fixed[e.Source] == nil {
			fixed[e.Source] = map[key]int64{}
		}
		for _, line := range e.Lines {
			fixed[e.Source][key{line.Account, line.Paper}] += line.Amount.Amount
		}
	}
	first := "" // The first day on which something can still be written.
	if l.closed != "" {
		at, _ := time.Parse("2006-01", l.closed)
		first = at.AddDate(0, 1, 0).Format(time.DateOnly)
	}
	l.entries = kept
	put := func(e Entry) {
		before, was := fixed[e.Source]
		delete(fixed, e.Source)
		late := was
		sums := map[key]int64{}
		for _, line := range e.Lines {
			sums[key{line.Account, line.Paper}] += line.Amount.Amount
		}
		for k, n := range before {
			sums[k] -= n
		}
		late = late || e.Day[:7] <= booked // It came into a month that was fixed without it.
		e.ID, e.Lines = e.Source, nil
		if late {
			e.ID, e.Day, e.Text = e.Source+"~"+first[:7], max(e.Day, first), usualCategory{Name: l.chart.names["correction"]}.in(l.chart.language)+": "+e.Text
		}
		e.Month = e.Day[:7]
		for k, n := range sums {
			if n != 0 {
				e.Lines = append(e.Lines, EntryLine{k.account, l.amount(n), k.paper})
			}
		}
		if len(e.Lines) == 0 {
			return
		}
		slices.SortFunc(e.Lines, func(a, b EntryLine) int {
			return cmp.Or(cmp.Compare(b.Amount.Amount, a.Amount.Amount), strings.Compare(a.Account, b.Account), strings.Compare(a.Paper, b.Paper))
		})
		l.entries = append(l.entries, e)
	}
	for _, e := range want {
		put(e)
	}
	for _, source := range slices.Sorted(maps.Keys(fixed)) { // What is not in the books any more.
		put(Entry{Source: source, Day: first, Text: source})
	}
	slices.SortFunc(l.entries, func(a, b Entry) int {
		return cmp.Or(strings.Compare(a.Day, b.Day), strings.Compare(a.ID, b.ID))
	})
}

// worth is an amount in the currency of the books. rate is what one of its currency was worth.
func (l *ledger) worth(a Amount, rate float64) (int64, bool) {
	if strings.EqualFold(a.Currency, l.currency) {
		return a.Amount, true
	}
	if rate <= 0 {
		return 0, false
	}
	return exchange(a.Amount, a.Currency, l.currency, rate), true
}

// cleared is what one payment takes off what is owed for a paper.
type cleared struct {
	paper Paper
	side  string // receivable or payable
	group string // An invoice and its credit notes are one thing that is owed.
	cents int64
}

// write makes the entries of everything in the books.
func (l *ledger) write(ctx context.Context, tx *shared.Tx, b Business) ([]Entry, error) {
	papers, err := readPapers(ctx, tx, map[string]any{"issued": map[string]any{"set": true}, "kind": map[string]any{"in": []any{"invoice", "credit", "bill", "receipt"}}})
	if err != nil {
		return nil, err
	}
	lines, err := movements(ctx, tx, nil)
	if err != nil {
		return nil, err
	}
	byID, issued, first := map[string]Movement{}, map[string]Paper{}, map[string]string{}
	l.chart.transfers = map[string]string{}
	for _, m := range lines {
		byID[m.ID], l.chart.transfers[m.ID] = m, m.Account
		if first[m.Account] == "" || m.Day < first[m.Account] {
			first[m.Account] = m.Day
		}
	}
	for _, p := range papers {
		issued[p.ID] = p
	}
	var all []Entry
	entry := func(source, on, text string, lines ...EntryLine) {
		lines = slices.DeleteFunc(lines, func(line EntryLine) bool { return line.Amount.Amount == 0 })
		if len(lines) > 0 {
			all = append(all, Entry{Source: source, Day: on, Text: strings.TrimSpace(text), Lines: lines})
		}
	}
	line := func(account string, cents int64) EntryLine {
		return EntryLine{Account: account, Amount: l.amount(cents)}
	}

	for _, id := range slices.Sorted(maps.Keys(l.chart.accounts)) {
		a := l.chart.accounts[id]
		if a.Private || a.Opening == nil || a.Opening.Amount == 0 {
			continue
		}
		cents, ok := l.worth(Amount{a.Opening.Amount, cmp.Or(a.Opening.Currency, a.Currency)}, a.OpeningRate)
		if !ok {
			l.lacking = append(l.lacking, Lacking{"account", id, a.Name, *a.Opening, "the exchange rate at the start"})
			continue
		}
		on := cmp.Or(a.OpenedOn, first[id], s0(l.closed))
		if on == "" {
			continue // Nothing happened there yet.
		}
		entry("opening-"+id, on, a.Name, line(l.chart.bank(id), cents), line(l.chart.system(opening), -cents))
	}

	paid := map[string][]cleared{} // by bank line
	for _, p := range papers {
		if p.Gross == nil {
			continue
		}
		of := p
		if invoice, there := issued[p.Of]; there && p.Kind == "credit" && invoice.Currency == p.Currency {
			of = invoice // It goes back at the rate at which it was sold.
		}
		rate := l.rate(of, byID)
		gross, ok := l.worth(*p.money(p.cents(p.Gross)), rate)
		if !ok {
			l.lacking = append(l.lacking, Lacking{"paper", p.ID, cmp.Or(p.Number, p.PartyName, p.Title), *p.Gross, "the exchange rate of its day"})
			continue
		}
		side, sign, sells := payable, int64(-1), p.Kind == "invoice" || p.Kind == "credit"
		if sells {
			side = receivable
			if p.Kind == "invoice" {
				sign = 1
			}
		}
		group := p.ID
		if p.Kind == "credit" && of.ID != p.ID {
			group = of.ID
		}
		// sign is the side of what is owed: a debit when a customer owes it.
		owed := line(l.chart.system(side), gross*sign)
		owed.Paper = group
		made := []EntryLine{owed}
		category := p.Category
		if category == "" && sells {
			category = "sales"
		}
		taxes := p.Taxes
		if len(taxes) == 0 {
			one := PaperTax{Base: *p.money(p.cents(p.Gross) - p.cents(p.Tax)), Amount: *p.money(p.cents(p.Tax))}
			if one.Base.Amount != 0 && one.Amount.Amount != 0 {
				one.Rate = math.Round(float64(one.Amount.Amount) / float64(one.Base.Amount) * 100)
			}
			taxes = []PaperTax{one}
		}
		left := gross
		for i, t := range taxes {
			tax, _ := l.worth(*p.money(t.Amount.Amount), rate)
			net, _ := l.worth(*p.money(t.Base.Amount), rate)
			if b.SmallBusiness {
				net, tax = net+tax, 0
			}
			if i == len(taxes)-1 {
				net = left - tax // Without a cent lost to rounding.
			}
			left -= net + tax
			way, account := "in", ""
			if sells {
				way = "out"
			}
			switch {
			case category == "":
				account = l.chart.system(uncosted)
			case b.SmallBusiness:
				account = l.chart.of(category, "", 0)
			default:
				account = l.chart.of(category, t.Kind, t.Rate)
			}
			made = append(made, line(account, -net*sign))
			if tax != 0 {
				made = append(made, line(l.chart.tax(way, t.Rate), -tax*sign))
			}
		}
		text := strings.Join(slices.DeleteFunc([]string{p.Number, p.PartyName, p.Title}, func(part string) bool { return part == "" }), ", ")
		entry("paper-"+p.ID, p.Issued, text, made...)

		// What each payment clears. The last one clears the rest, to the cent.
		var sum, before int64
		clear := func(cents int64) int64 {
			sum += cents
			now := share(gross, sum, p.cents(p.Gross))
			defer func() { before = now }()
			return now - before
		}
		for i, payment := range p.Payments {
			cents := clear(payment.Amount.Amount)
			if _, there := byID[payment.Movement]; there {
				paid[payment.Movement] = append(paid[payment.Movement], cleared{p, side, group, cents * sign})
				continue
			}
			rest := line(l.chart.system(side), -cents*sign)
			rest.Paper = group
			entry("payment-"+p.ID+"-"+strconv.Itoa(i+1), payment.On, text, line(l.chart.system(unseen), cents*sign), rest)
		}
		// Another program says that it is paid, without the payments.
		open := p.cents(p.Gross) - p.cents(p.Credited) - sum - p.cents(p.Open)
		if p.From == nil || p.State == "cancelled" {
			open = 0
		}
		if open != 0 {
			cents := clear(open)
			rest := line(l.chart.system(side), -cents*sign)
			rest.Paper = group
			entry("paid-"+p.ID, max(p.PaidOn, p.Issued), text, line(l.chart.system(unseen), cents*sign), rest)
		}
	}

	for _, m := range lines {
		bank := l.chart.accounts[m.Account]
		clears := paid[m.ID]
		text := strings.Join(slices.DeleteFunc([]string{m.Name, m.Text}, func(part string) bool { return part == "" }), ", ")
		if bank.Private { // The owner paid it out of their own pocket.
			for i, c := range clears {
				rest := line(l.chart.system(c.side), -c.cents)
				rest.Paper = c.group
				entry("movement-"+m.ID+"-"+strconv.Itoa(i+1), m.Day, text, line(l.own(), c.cents), rest)
			}
			continue
		}
		rate := m.Rate
		if len(m.Matches) > 0 && strings.EqualFold(m.Amount.Currency, l.currency) {
			rate = 0
		}
		cents, ok := l.worth(m.Amount, rate)
		if !ok {
			l.lacking = append(l.lacking, Lacking{"movement", m.ID, m.Name, m.Amount, "the exchange rate of its day"})
			continue
		}
		made, left := []EntryLine{line(l.chart.bank(m.Account), cents)}, m.Amount.Amount
		rest := cents
		for _, c := range clears {
			one := line(l.chart.system(c.side), -c.cents)
			one.Paper = c.group
			made, rest = append(made, one), rest-c.cents
		}
		for _, match := range m.Matches {
			paid := match.Amount.Amount
			if match.Amount.Currency != m.Amount.Currency {
				paid = abs(m.Amount.Amount)
			}
			if m.Amount.Amount < 0 {
				paid = -paid
			}
			left -= paid
		}
		if left != 0 {
			over := cents
			if left != m.Amount.Amount {
				over, _ = l.worth(Amount{left, m.Amount.Currency}, rate)
			}
			made, rest = append(made, l.other(m, over, b)...), rest-over
		}
		if rest != 0 { // The rate was another one when it was paid.
			account := l.chart.system(suspense)
			switch {
			case !foreign(l, m, clears): // A paper that is not in the books any more.
			case rest > 0:
				account = l.chart.system(gain)
			default:
				account = l.chart.system(loss)
			}
			made = append(made, line(account, -rest))
		}
		entry("movement-"+m.ID, m.Day, text, made...)
	}
	return all, nil
}

func foreign(l *ledger, m Movement, clears []cleared) bool {
	return len(clears) > 0 && (!strings.EqualFold(m.Amount.Currency, l.currency) || slices.ContainsFunc(clears, func(c cleared) bool { return !strings.EqualFold(c.paper.Currency, l.currency) }))
}

// s0 is the first day of a year, for a balance that has no day.
func s0(month string) string {
	if month == "" {
		return ""
	}
	return month[:4] + "-01-01"
}

// own is the account for money that the owner put in or took out.
func (l *ledger) own() string {
	for _, id := range slices.Sorted(maps.Keys(l.chart.categories)) {
		if l.chart.categories[id].Kind == "own" && (id == "own" || l.chart.categories["own"].Kind == "") {
			return l.chart.of(id, "", 0)
		}
	}
	return l.chart.system(opening)
}

// other is what a bank line was for, as far as it pays no paper.
func (l *ledger) other(m Movement, cents int64, b Business) []EntryLine {
	line := func(account string, cents int64) EntryLine {
		return EntryLine{Account: account, Amount: l.amount(cents)}
	}
	c := l.chart.categories[m.Category]
	switch {
	case m.State == "left-out":
		return []EntryLine{line(l.own(), -cents)}
	case m.Transfer != "":
		if other, there := l.chart.transfers[m.Transfer]; there && l.chart.accounts[other].Private {
			return []EntryLine{line(l.own(), -cents)}
		}
		return []EntryLine{line(l.chart.system(transit), -cents)}
	case c.Kind == "transfer":
		return []EntryLine{line(l.chart.system(transit), -cents)}
	case m.State == "question" || m.Category == "":
		return []EntryLine{line(l.chart.system(suspense), -cents)}
	}
	if c.TaxRate == nil || *c.TaxRate <= 0 || c.Kind != "income" && c.Kind != "cost" || b.SmallBusiness {
		return []EntryLine{line(l.chart.of(m.Category, "", 0), -cents)}
	}
	rate, way := *c.TaxRate, "in"
	if c.Kind == "income" {
		way = "out"
	}
	tax := int64(math.Round(float64(cents) * rate / (100 + rate)))
	return []EntryLine{line(l.chart.of(m.Category, "standard", rate), tax-cents), line(l.chart.tax(way, rate), -tax)}
}

// rate is what one of the currency of a paper was worth: what somebody said, or what its first
// payment shows.
func (l *ledger) rate(p Paper, lines map[string]Movement) float64 {
	if p.Rate > 0 {
		return p.Rate
	}
	for _, payment := range p.Payments {
		if m, there := lines[payment.Movement]; there && m.Rate > 0 && (strings.EqualFold(m.Amount.Currency, l.currency) || m.Amount.Currency == p.Currency) {
			return m.Rate
		}
	}
	return 0
}
