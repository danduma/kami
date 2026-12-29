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
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"kami/internal/shared"
)

func (s *Service) ledgerCommands() []shared.Command {
	return []shared.Command{
		command("ledger.start", "Makes a full ledger with double entries of the cash book, with everything that is in the books so far. The papers and bank lines stay as they are. chart is general, or skr03 for Germany; without it the usual one of the country is taken. It can be started again with another chart as long as no month was closed with it.",
			`{"chart":"general"}`, false, s.startLedger),
		command("ledger.make", "Writes the entries down as the books are now, so that they can be read with query. books does not need it: it always reads what is newest.", `{}`, false, func(ctx context.Context, tx *shared.Tx, _ struct{}) (any, error) { return s.keepLedger(ctx, tx) }),
		command("ledger.add", "Writes an entry that no paper and no bank line shows, such as the wear of a machine, as the accountant said it. Debit is above 0, credit below 0, in cents, and together they are 0. account is the number or the id.",
			`{"day":"2026-12-31","text":"Wear of the printer","lines":[{"account":"6950","amount":120000},{"account":"1510","amount":-120000}]}`, false, s.addEntry),
		command("ledger.remove", "Takes out an entry that was written with ledger.add.", `{"id":"id"}`, false, s.removeEntry),
		command("ledger.account", "Makes an account of the ledger, or changes the number and name of one. type is asset, liability, equity, income or cost.",
			`{"id":"","number":"1510","name":"Machines","type":"asset"}`, false, s.setLedgerAccount),
		command("ledger.rate", "Says what one unit of the currency of a paper was worth in the currency of the books, on its day.", `{"paper":"id","rate":0.92,"on":"2026-12-30"}`, false, s.ratePaper),
		command("books", "Reads the ledger. name is result (earned and spent, by the date on the paper), balance (what the business has, owes and owns on the day to), items (what customers and the business still owe), trial (all accounts) or account (the entries of one, by its number or id). lacking is what is in no sum yet, and why.",
			`{"name":"balance","from":"2026-01-01","to":"2026-12-31","account":""}`, true, s.books),
		{Name: "ledger.export", About: "Makes a ZIP file of the ledger for the accountant or their program: the journal, all accounts, the result, the balance sheet and the open items as tables. The journal can have the form that they name: pairs puts debit and credit into one row, columns are the columns in their order with the name each gets there. There are number, day, text, debit, credit, amount, account, accountName, contra, contraName, currency, paper, party and source.",
			Input: `{"from":"2026-01-01","to":"2026-12-31","pairs":true,"columns":[["amount","Betrag"],["account","Soll"],["contra","Haben"],["day","Datum"],["paper","Beleg"],["text","Text"]],"separator":";","decimal":",","days":"02.01.2006"}`, Work: s.exportLedger},
	}
}

func (s *Service) startLedger(ctx context.Context, tx *shared.Tx, in struct {
	Chart string `json:"chart"`
}) (any, error) {
	b, err := business(ctx, tx)
	if err != nil {
		return nil, err
	}
	known, err := plans()
	if err != nil {
		return nil, err
	}
	if b.Currency == "" {
		return nil, shared.Refuse("the ledger is kept in one currency. Say it first, in currency of the record main of business")
	}
	if in.Chart == "" {
		in.Chart = cmp.Or(b.Chart, "general")
		for _, id := range slices.Sorted(maps.Keys(known.Plans)) {
			if b.Chart == "" && slices.Contains(known.Plans[id].For, strings.ToUpper(b.Country)) {
				in.Chart = id
			}
		}
	}
	if _, there := known.Plans[in.Chart]; !there {
		return nil, shared.Refuse("there is no chart of accounts %q. There are %s", in.Chart, strings.Join(slices.Sorted(maps.Keys(known.Plans)), " and "))
	}
	if b.Chart != "" && b.Chart != in.Chart {
		booked, err := tx.All(ctx, "periods", map[string]any{"state": "closed"})
		if err != nil {
			return nil, err
		}
		if len(booked) > 0 {
			return nil, shared.Refuse("months are closed with the other chart. The numbers of the accounts can be changed with ledger.account")
		}
		// Those by hand keep their accounts.
		used := map[string]bool{}
		entries, err := tx.All(ctx, "entries", map[string]any{"source": byHand})
		if err != nil {
			return nil, err
		}
		for _, r := range entries {
			var e Entry
			if err := r.Read(&e); err != nil {
				return nil, err
			}
			for _, line := range e.Lines {
				used[line.Account] = true
			}
		}
		accounts, err := tx.All(ctx, "chart", nil)
		if err != nil {
			return nil, err
		}
		for _, r := range accounts {
			if !used[r.ID] {
				if err := tx.Delete(ctx, "chart", r.ID); err != nil {
					return nil, err
				}
			}
		}
	}
	if _, err := tx.Put(ctx, "business", "main", map[string]any{"chart": in.Chart}); err != nil {
		return nil, err
	}
	return s.keepLedger(ctx, tx)
}

// fixLedger lets the entries of closed months stay, if there is a ledger.
func (s *Service) fixLedger(ctx context.Context, tx *shared.Tx) error {
	b, err := business(ctx, tx)
	if err == nil && b.Chart != "" {
		_, err = s.keepLedger(ctx, tx)
	}
	return err
}

// keepLedger writes the entries. Those of closed months stay from then on.
func (s *Service) keepLedger(ctx context.Context, tx *shared.Tx) (any, error) {
	l, err := s.ledger(ctx, tx)
	if err != nil {
		return nil, err
	}
	if err := l.chart.keep(ctx, tx); err != nil {
		return nil, err
	}
	there, err := tx.All(ctx, "entries", nil)
	if err != nil {
		return nil, err
	}
	old := map[string]bool{}
	for _, r := range there {
		old[r.ID] = true
	}
	for _, e := range l.entries {
		delete(old, e.ID)
		if _, err := tx.Put(ctx, "entries", e.ID, e); err != nil {
			return nil, err
		}
	}
	for _, id := range slices.Sorted(maps.Keys(old)) {
		if err := tx.Delete(ctx, "entries", id); err != nil {
			return nil, err
		}
	}
	months, err := tx.All(ctx, "periods", map[string]any{"state": "closed"})
	if err != nil {
		return nil, err
	}
	for _, r := range months {
		if _, err := tx.Put(ctx, "periods", r.ID, map[string]any{"booked": true}); err != nil {
			return nil, err
		}
	}
	return map[string]any{"entries": len(l.entries), "accounts": len(l.chart.all), "fixedUntil": l.closed, "lacking": l.lacking}, nil
}

func (s *Service) addEntry(ctx context.Context, tx *shared.Tx, in struct {
	Day   string `json:"day"`
	Text  string `json:"text"`
	Lines []struct {
		Account string `json:"account"`
		Amount  int64  `json:"amount"`
	} `json:"lines"`
}) (any, error) {
	l, err := s.ledger(ctx, tx)
	if err != nil {
		return nil, err
	}
	if err := cmp.Or(day(in.Day), s.monthIsOpen(ctx, tx, in.Day)); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Text) == "" {
		return nil, shared.Refuse("say in text what this is")
	}
	e, sum := Entry{Day: in.Day, Month: in.Day[:7], Text: strings.TrimSpace(in.Text), Source: byHand}, int64(0)
	for _, one := range in.Lines {
		id, err := l.chart.find(one.Account)
		if err != nil {
			return nil, err
		}
		if one.Amount == 0 {
			continue
		}
		e.Lines, sum = append(e.Lines, EntryLine{Account: id, Amount: l.amount(one.Amount)}), sum+one.Amount
	}
	if sum != 0 || len(e.Lines) < 2 {
		return nil, shared.Refuse("debit and credit have to be the same. Together these lines are %s", l.amount(sum))
	}
	if err := l.chart.keep(ctx, tx); err != nil {
		return nil, err
	}
	r, err := tx.Put(ctx, "entries", "", e)
	return map[string]string{"id": r.ID}, err
}

func (s *Service) removeEntry(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
	r, err := tx.Get(ctx, "entries", in.ID)
	if err != nil {
		return nil, shared.Refuse("there is no entry with the id %q", in.ID)
	}
	var e Entry
	if err := r.Read(&e); err != nil {
		return nil, err
	}
	if e.Source != byHand {
		return nil, shared.Refuse("this entry comes from the books. Change the paper or the bank line, and it follows")
	}
	if err := s.monthIsOpen(ctx, tx, e.Day); err != nil {
		return nil, err
	}
	return map[string]string{"id": in.ID}, tx.Delete(ctx, "entries", in.ID)
}

func (s *Service) setLedgerAccount(ctx context.Context, tx *shared.Tx, in struct{ ID, Number, Name, Type string }) (any, error) {
	l, err := s.ledger(ctx, tx)
	if err != nil {
		return nil, err
	}
	in.Number, in.Name = strings.TrimSpace(in.Number), strings.TrimSpace(in.Name)
	for id, a := range l.chart.all {
		if in.Number != "" && a.Number == in.Number && id != in.ID {
			return nil, shared.Refuse("%s is %s already", a.Number, a.Name)
		}
	}
	set := map[string]any{}
	if in.ID != "" {
		if in.ID, err = l.chart.find(in.ID); err != nil {
			return nil, err
		}
	} else {
		if in.Number == "" || in.Name == "" || !slices.Contains([]string{"asset", "liability", "equity", "income", "cost"}, in.Type) {
			return nil, shared.Refuse("a new account needs number, name, and type: asset, liability, equity, income or cost")
		}
		in.ID, set["type"], set["group"] = "own-"+in.Number, in.Type, "other"
	}
	if in.Number != "" {
		set["number"] = in.Number
	}
	if in.Name != "" {
		set["name"] = in.Name
	}
	if err := l.chart.keep(ctx, tx); err != nil {
		return nil, err
	}
	_, err = tx.Put(ctx, "chart", in.ID, set)
	return map[string]string{"id": in.ID}, err
}

func (s *Service) ratePaper(ctx context.Context, tx *shared.Tx, in struct {
	Paper string  `json:"paper"`
	Rate  float64 `json:"rate"`
	On    string  `json:"on"`
}) (any, error) {
	p, err := paper(ctx, tx, in.Paper)
	if err != nil {
		return nil, err
	}
	if in.Rate <= 0 || in.Rate > 1e9 {
		return nil, shared.Refuse("the rate is how much of the main currency one unit was, such as 0.92")
	}
	on := cmp.Or(in.On, p.Issued)
	if err := day(on); err != nil {
		return nil, err
	}
	_, err = tx.Put(ctx, "papers", p.ID, map[string]any{"rate": in.Rate, "rateOn": on})
	return map[string]string{"id": p.ID}, err
}

// BookSum is an account of the ledger with what is on it.
type BookSum struct {
	ID       string `json:"id"`
	Number   string `json:"number"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Category string `json:"category,omitempty"`
	Amount   int64  `json:"amount"` // As one reads it: income and what is owed are above 0.
}

// Books is a page of the ledger.
type Books struct {
	Name     string    `json:"name"`
	From     string    `json:"from,omitempty"`
	To       string    `json:"to"`
	Currency string    `json:"currency"`
	Closed   string    `json:"closedUntil,omitempty"`
	Lacking  []Lacking `json:"lacking"`

	Income []BookSum  `json:"income,omitempty"`
	Costs  []BookSum  `json:"costs,omitempty"`
	Months []MonthSum `json:"months,omitempty"`
	Sum    *struct {
		Income int64 `json:"income"`
		Costs  int64 `json:"costs"`
		Profit int64 `json:"profit"`
	} `json:"sum,omitempty"`

	Has  []BookSum `json:"has,omitempty"`
	Owes []BookSum `json:"owes,omitempty"`
	Owns []BookSum `json:"owns,omitempty"`
	All  *struct {
		Has  int64 `json:"has"`
		Owes int64 `json:"owes"`
		Owns int64 `json:"owns"`
	} `json:"all,omitempty"`

	FromCustomers []Item `json:"fromCustomers,omitempty"`
	ToPay         []Item `json:"toPay,omitempty"`

	Accounts []Trial `json:"accounts,omitempty"`
	Entries  []Past  `json:"entries,omitempty"`
}

// Item is a paper that is not paid, as the ledger has it.
type Item struct {
	Paper  string `json:"paper"`
	Number string `json:"number,omitempty"`
	Name   string `json:"name,omitempty"`
	Day    string `json:"day,omitempty"`
	Due    string `json:"due,omitempty"`
	Amount int64  `json:"amount"`
}

// Trial is an account with what it had, what came to it, and what it has.
type Trial struct {
	ID     string `json:"id"`
	Number string `json:"number"`
	Name   string `json:"name"`
	Type   string `json:"type"`
	Before int64  `json:"before"`
	Debit  int64  `json:"debit"`
	Credit int64  `json:"credit"`
	After  int64  `json:"after"`
}

// Past is an entry as one account sees it.
type Past struct {
	ID     string `json:"id"`
	Day    string `json:"day"`
	Text   string `json:"text"`
	Amount int64  `json:"amount"`
	Sum    int64  `json:"sum"`
	Source string `json:"source"`
}

type booksInput struct {
	Name    string `json:"name"`
	From    string `json:"from"`
	To      string `json:"to"`
	Account string `json:"account"`
}

// yearOf is the first day of the business year that a day is in.
func (l *ledger) yearOf(on string) string {
	at, _ := time.Parse(time.DateOnly, on)
	first := time.Date(at.Year(), time.Month(l.from), 1, 0, 0, 0, 0, time.UTC)
	if first.After(at) {
		first = first.AddDate(-1, 0, 0)
	}
	return first.Format(time.DateOnly)
}

func (s *Service) books(ctx context.Context, tx *shared.Tx, in booksInput) (any, error) {
	l, err := s.ledger(ctx, tx)
	if err != nil {
		return nil, err
	}
	if in.To = cmp.Or(in.To, s.today()); day(in.To) != nil {
		return nil, day(in.To)
	}
	if in.From = cmp.Or(in.From, l.yearOf(in.To)); day(in.From) != nil {
		return nil, day(in.From)
	}
	return l.read(ctx, tx, in)
}

func (l *ledger) read(ctx context.Context, tx *shared.Tx, in booksInput) (Books, error) {
	done := Books{Name: in.Name, From: in.From, To: in.To, Currency: l.currency, Closed: l.closed, Lacking: append([]Lacking{}, l.lacking...)}
	switch in.Name {
	case "result":
		l.result(&done)
	case "balance":
		done.From = ""
		l.balance(&done)
	case "trial":
		done.Accounts = l.trial(in.From, in.To)
	case "items":
		done.From = ""
		return done, l.items(ctx, tx, &done)
	case "account":
		id, err := l.chart.find(in.Account)
		if err != nil {
			return done, err
		}
		var sum int64
		for _, e := range l.entries {
			for _, line := range e.Lines {
				if line.Account != id || e.Day > in.To {
					continue
				}
				if sum += line.Amount.Amount; e.Day >= in.From {
					done.Entries = append(done.Entries, Past{e.ID, e.Day, e.Text, line.Amount.Amount, sum, e.Source})
				}
			}
		}
	default:
		return done, shared.Refuse("there are no books %q. There are result, balance, items, trial and account", in.Name)
	}
	return done, nil
}

func (l *ledger) trial(from, to string) []Trial {
	sums := map[string]*Trial{}
	for _, e := range l.entries {
		if e.Day > to {
			break
		}
		for _, line := range e.Lines {
			t := sums[line.Account]
			if t == nil {
				a := l.chart.all[line.Account]
				t = &Trial{ID: line.Account, Number: a.Number, Name: a.Name, Type: a.Type}
				sums[line.Account] = t
			}
			switch n := line.Amount.Amount; {
			case e.Day < from:
				t.Before += n
			case n > 0:
				t.Debit += n
			default:
				t.Credit -= n
			}
			t.After += line.Amount.Amount
		}
	}
	all := []Trial{}
	for _, t := range sums {
		all = append(all, *t)
	}
	slices.SortFunc(all, func(a, b Trial) int {
		return cmp.Or(strings.Compare(a.Number, b.Number), strings.Compare(a.ID, b.ID))
	})
	return all
}

func (l *ledger) sum(t Trial, amount int64) BookSum {
	return BookSum{t.ID, t.Number, t.Name, t.Type, l.chart.all[t.ID].Category, amount}
}

func (l *ledger) result(done *Books) {
	done.Income, done.Costs, done.Months = []BookSum{}, []BookSum{}, monthsBetween(done.From, done.To)
	done.Sum = &struct {
		Income int64 `json:"income"`
		Costs  int64 `json:"costs"`
		Profit int64 `json:"profit"`
	}{}
	for _, t := range l.trial(done.From, done.To) {
		switch n := t.Debit - t.Credit; {
		case t.Type == "income" && t.Debit+t.Credit != 0:
			done.Income, done.Sum.Income = append(done.Income, l.sum(t, -n)), done.Sum.Income-n
		case t.Type == "cost" && t.Debit+t.Credit != 0:
			done.Costs, done.Sum.Costs = append(done.Costs, l.sum(t, n)), done.Sum.Costs+n
		}
	}
	done.Sum.Profit = done.Sum.Income - done.Sum.Costs
	for _, e := range l.entries {
		at := slices.IndexFunc(done.Months, func(m MonthSum) bool { return m.Month == e.Month })
		if at < 0 || e.Day < done.From || e.Day > done.To {
			continue
		}
		for _, line := range e.Lines {
			switch m := &done.Months[at]; l.chart.all[line.Account].Type {
			case "income":
				m.Income -= line.Amount.Amount
				m.Profit -= line.Amount.Amount
			case "cost":
				m.Costs += line.Amount.Amount
				m.Profit -= line.Amount.Amount
			}
		}
	}
}

// balance puts what the business has beside what it owes. The rest belongs to the owner.
func (l *ledger) balance(done *Books) {
	done.Has, done.Owes, done.Owns = []BookSum{}, []BookSum{}, []BookSum{}
	done.All = &struct {
		Has  int64 `json:"has"`
		Owes int64 `json:"owes"`
		Owns int64 `json:"owns"`
	}{}
	var taxes, now, earlier int64
	year := l.yearOf(done.To)
	for _, t := range l.trial(year, done.To) {
		switch group := l.chart.all[t.ID].Group; {
		case t.Type == "income" || t.Type == "cost":
			now, earlier = now-(t.Debit-t.Credit), earlier-t.Before
		case t.After == 0:
		case t.Type == "equity":
			done.Owns = append(done.Owns, l.sum(t, -t.After))
		case group == "tax":
			taxes -= t.After
		// An account that is overdrawn is a debt, and a supplier who owes something is not.
		case t.After > 0:
			done.Has = append(done.Has, l.sum(t, t.After))
		default:
			done.Owes = append(done.Owes, l.sum(t, -t.After))
		}
	}
	word := func(id string) string { return usualCategory{Name: l.chart.names[id]}.in(l.chart.language) }
	switch {
	case taxes > 0:
		done.Owes = append(done.Owes, BookSum{ID: "taxes", Name: word("taxes"), Type: "liability", Amount: taxes})
	case taxes < 0:
		done.Has = append(done.Has, BookSum{ID: "taxes", Name: word("taxes"), Type: "asset", Amount: -taxes})
	}
	if earlier != 0 {
		done.Owns = append(done.Owns, BookSum{ID: "earlier", Name: word("earlier"), Type: "equity", Amount: earlier})
	}
	done.Owns = append(done.Owns, BookSum{ID: "result", Name: word("result"), Type: "equity", Amount: now})
	for _, one := range done.Has {
		done.All.Has += one.Amount
	}
	for _, one := range done.Owes {
		done.All.Owes += one.Amount
	}
	for _, one := range done.Owns {
		done.All.Owns += one.Amount
	}
}

func (l *ledger) items(ctx context.Context, tx *shared.Tx, done *Books) error {
	open := map[string]map[string]int64{receivable: {}, payable: {}}
	for _, e := range l.entries {
		for _, line := range e.Lines {
			if sums := open[line.Account]; sums != nil && e.Day <= done.To {
				sums[line.Paper] += line.Amount.Amount
			}
		}
	}
	list := func(sums map[string]int64, sign int64) ([]Item, error) {
		all := []Item{}
		for id, n := range sums {
			if n == 0 {
				continue
			}
			one := Item{Paper: id, Amount: n * sign}
			if id != "" {
				if p, err := paper(ctx, tx, id); err == nil {
					one.Number, one.Name, one.Day, one.Due = p.Number, p.PartyName, p.Issued, p.Due
				}
			}
			all = append(all, one)
		}
		slices.SortFunc(all, func(a, b Item) int {
			return cmp.Or(strings.Compare(cmp.Or(a.Due, a.Day), cmp.Or(b.Due, b.Day)), strings.Compare(a.Paper, b.Paper))
		})
		return all, nil
	}
	var err error
	if done.FromCustomers, err = list(open[receivable], 1); err != nil {
		return err
	}
	done.ToPay, err = list(open[payable], -1)
	return err
}

type exportInput struct {
	From      string      `json:"from"`
	To        string      `json:"to"`
	Pairs     bool        `json:"pairs"`
	Columns   [][2]string `json:"columns"`
	Separator string      `json:"separator"`
	Decimal   string      `json:"decimal"`
	Days      string      `json:"days"`
}

var exportColumns = []string{"number", "day", "text", "debit", "credit", "amount", "account", "accountName", "contra", "contraName", "currency", "paper", "party", "source"}

// pair is one debit and one credit of the same amount.
type pair struct {
	debit, credit EntryLine
	cents         int64
}

// pairs takes an entry apart into rows with two accounts each.
func (e Entry) pairs() []pair {
	var debit, credit []EntryLine
	for _, line := range e.Lines {
		if line.Amount.Amount > 0 {
			debit = append(debit, line)
		} else {
			line.Amount.Amount = -line.Amount.Amount
			credit = append(credit, line)
		}
	}
	var all []pair
	for len(debit) > 0 && len(credit) > 0 {
		cents := min(debit[0].Amount.Amount, credit[0].Amount.Amount)
		all = append(all, pair{debit[0], credit[0], cents})
		if debit[0].Amount.Amount -= cents; debit[0].Amount.Amount == 0 {
			debit = debit[1:]
		}
		if credit[0].Amount.Amount -= cents; credit[0].Amount.Amount == 0 {
			credit = credit[1:]
		}
	}
	return all
}

func (s *Service) exportLedger(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in exportInput
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	var l *ledger
	var b Business
	papers, pages := map[string]Paper{}, map[string]Books{}
	err := d.Update(ctx, author, func(tx *shared.Tx) error {
		if _, err := s.keepLedger(ctx, tx); err != nil {
			return err
		}
		var err error
		if b, err = business(ctx, tx); err != nil {
			return err
		}
		if l, err = s.ledger(ctx, tx); err != nil {
			return err
		}
		in.To = cmp.Or(in.To, s.today())
		if err := day(in.To); err != nil {
			return err
		}
		in.From = cmp.Or(in.From, l.yearOf(in.To))
		if err := day(in.From); err != nil {
			return err
		}
		for _, name := range []string{"result", "balance", "items", "trial"} {
			if pages[name], err = l.read(ctx, tx, booksInput{Name: name, From: in.From, To: in.To}); err != nil {
				return err
			}
		}
		all, err := readPapers(ctx, tx, nil)
		for _, p := range all {
			papers[p.ID] = p
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	comma := decimalComma(b.Language)
	in.Separator, in.Decimal, in.Days = cmp.Or(in.Separator, map[bool]string{true: ";", false: ","}[comma]), cmp.Or(in.Decimal, map[bool]string{true: ",", false: "."}[comma]), cmp.Or(in.Days, time.DateOnly)
	if utf8.RuneCountInString(in.Separator) != 1 || strings.ContainsAny(in.Separator, "\"\r\n") || in.Decimal != "," && in.Decimal != "." {
		return nil, shared.Refuse("separator is one sign such as ; and decimal is a comma or a point")
	}
	if len(in.Columns) == 0 {
		names := []string{"number", "day", "text", "account", "accountName", "debit", "credit", "currency", "paper", "party", "source"}
		if in.Pairs {
			names = []string{"number", "day", "text", "amount", "currency", "account", "contra", "paper", "party", "source"}
		}
		for _, name := range names {
			in.Columns = append(in.Columns, [2]string{name, name})
		}
	}
	for _, column := range in.Columns {
		if !slices.Contains(exportColumns, column[0]) {
			return nil, shared.Refuse("there is no column %q. There are %s", column[0], strings.Join(exportColumns, ", "))
		}
	}
	money := func(cents int64) string {
		text := l.amount(cents).String()
		return strings.Replace(strings.TrimSuffix(text, " "+l.currency), ".", in.Decimal, 1)
	}
	on := func(text string) string {
		at, err := time.Parse(time.DateOnly, text)
		if err != nil {
			return ""
		}
		return at.Format(in.Days)
	}
	header := []string{}
	for _, column := range in.Columns {
		header = append(header, column[1])
	}
	journal, number := [][]string{header}, 0
	for _, e := range l.entries {
		if e.Day < in.From || e.Day > in.To {
			continue
		}
		number++
		one := map[string]string{"number": strconv.Itoa(number), "day": on(e.Day), "text": safe(e.Text), "currency": l.currency, "source": e.Source}
		row := func(more map[string]string, paper string) {
			maps.Copy(one, more)
			p := papers[paper]
			one["paper"], one["party"] = safe(cmp.Or(p.Number, p.Reference)), safe(p.PartyName)
			var cells []string
			for _, column := range in.Columns {
				cells = append(cells, one[column[0]])
			}
			journal = append(journal, cells)
		}
		of := ""
		for _, line := range e.Lines {
			of = cmp.Or(of, line.Paper)
		}
		if in.Pairs {
			for _, p := range e.pairs() {
				a, c := l.chart.all[p.debit.Account], l.chart.all[p.credit.Account]
				row(map[string]string{"amount": money(p.cents), "debit": money(p.cents), "credit": money(p.cents), "account": a.Number, "accountName": safe(a.Name), "contra": c.Number, "contraName": safe(c.Name)}, cmp.Or(p.debit.Paper, p.credit.Paper, of))
			}
			continue
		}
		for _, line := range e.Lines {
			a, more := l.chart.all[line.Account], map[string]string{"debit": "", "credit": "", "amount": money(line.Amount.Amount)}
			if more["account"], more["accountName"] = a.Number, safe(a.Name); line.Amount.Amount > 0 {
				more["debit"] = money(line.Amount.Amount)
			} else {
				more["credit"] = money(-line.Amount.Amount)
			}
			row(more, cmp.Or(line.Paper, of))
		}
	}
	accounts := [][]string{{"Number", "Name", "Kind", "Before", "Debit", "Credit", "After"}}
	for _, t := range pages["trial"].Accounts {
		accounts = append(accounts, []string{t.Number, safe(t.Name), t.Type, money(t.Before), money(t.Debit), money(t.Credit), money(t.After)})
	}
	result, balance, items := [][]string{{"Part", "Number", "Name", "Amount"}}, [][]string{{"Part", "Number", "Name", "Amount"}}, [][]string{{"Part", "Number", "Party", "Date", "Due", "Amount"}}
	block := func(into *[][]string, part string, all []BookSum, sum int64) {
		for _, one := range all {
			*into = append(*into, []string{part, one.Number, safe(one.Name), money(one.Amount)})
		}
		*into = append(*into, []string{part, "", "Together", money(sum)})
	}
	r, sheet := pages["result"], pages["balance"]
	block(&result, "Income", r.Income, r.Sum.Income)
	block(&result, "Costs", r.Costs, r.Sum.Costs)
	result = append(result, []string{"Result", "", "", money(r.Sum.Profit)})
	block(&balance, "Has", sheet.Has, sheet.All.Has)
	block(&balance, "Owes", sheet.Owes, sheet.All.Owes)
	block(&balance, "Own money", sheet.Owns, sheet.All.Owns)
	for part, all := range map[string][]Item{"From customers": pages["items"].FromCustomers, "To pay": pages["items"].ToPay} {
		for _, one := range all {
			items = append(items, []string{part, safe(one.Number), safe(one.Name), on(one.Day), on(one.Due), money(one.Amount)})
		}
	}
	slices.SortStableFunc(items[1:], func(a, b []string) int { return strings.Compare(a[0], b[0]) })
	var out bytes.Buffer
	pack := zip.NewWriter(&out)
	for _, one := range []struct {
		name string
		rows [][]string
	}{{"Journal.csv", journal}, {"Accounts.csv", accounts}, {"Result.csv", result}, {"Balance sheet.csv", balance}, {"Open items.csv", items}} {
		w, err := pack.Create(one.name)
		if err != nil {
			return nil, err
		}
		if _, err := io.WriteString(w, "\ufeff"); err != nil {
			return nil, err
		}
		lines := csv.NewWriter(w)
		lines.Comma, _ = utf8.DecodeRuneInString(in.Separator)
		lines.UseCRLF = true
		if err := lines.WriteAll(one.rows); err != nil {
			return nil, err
		}
	}
	w, err := pack.Create("Read me.txt")
	if err == nil {
		_, err = io.WriteString(w, l.about(b, in))
	}
	if err := cmp.Or(err, pack.Close()); err != nil {
		return nil, err
	}
	file, err := d.SaveFile(ctx, strings.TrimSpace(cmp.Or(b.Name, "Books")+" ledger "+in.From+" "+in.To)+".zip", "application/zip", &out)
	return map[string]any{"file": file, "entries": number, "rows": len(journal) - 1, "lacking": l.lacking}, err
}

func (l *ledger) about(b Business, in exportInput) string {
	var out strings.Builder
	line := func(format string, args ...any) { fmt.Fprintf(&out, format+"\r\n", args...) }
	line("%s: ledger from %s to %s, in %s", cmp.Or(b.LegalName, b.Name), in.From, in.To, l.currency)
	line("Chart of accounts: %s", l.chart.plan.Name)
	line("")
	line("Invoices and bills count on the day of the paper. Bank lines without a paper count on the day of payment.")
	if l.closed != "" {
		line("The months until %s are closed. What changed later is a correction in the month after.", l.closed)
	} else {
		line("No month is closed yet, so entries can still change.")
	}
	for _, one := range l.lacking {
		line("Not in the ledger yet: %s, %s. It needs %s.", one.Text, one.Amount, one.Needs)
	}
	line("Kami made these entries from the books of the business. No accountant has checked them, and they are no tax return.")
	return out.String()
}
