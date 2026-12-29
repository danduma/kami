package company

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"kami/internal/shared"
)

type changeInput struct {
	Name   string `json:"name"`
	Flow   string `json:"flow"`
	Amount int64  `json:"amount"`
	On     string `json:"on"`
	Every  string `json:"every"`
	Until  string `json:"until"`
	// Paper moves the payment of an open paper to On, or leaves it out without a date.
	Paper string `json:"paper"`
}

type forecastInput struct {
	Weeks   int           `json:"weeks"`
	Changes []changeInput `json:"changes"`
}

// Expected is one thing that a week is made of.
type Expected struct {
	On     string `json:"on"`
	Name   string `json:"name"`
	Amount int64  `json:"amount"` // Below 0 it goes out.
	Kind   string `json:"kind"`   // invoice, bill, credit, repeats or change
	ID     string `json:"id,omitempty"`
	Why    string `json:"why,omitempty"`
	// Due and PaysAfter say the same as Why for an App, which writes it in the language of the
	// owner. PaysAfter is how many days late the customer usually pays; below 0 it is early.
	Due       string `json:"due,omitempty"`
	PaysAfter int    `json:"paysAfter,omitempty"`
	// Guess marks what is only an estimate.
	Guess bool `json:"guess,omitempty"`
}

type Week struct {
	From  string     `json:"from"`
	To    string     `json:"to"`
	Start int64      `json:"start"`
	In    int64      `json:"in"`
	Out   int64      `json:"out"`
	End   int64      `json:"end"`
	Items []Expected `json:"items"`
	// Changed is the end of the week with the changes of the what-if.
	Changed *int64 `json:"changed,omitempty"`
}

type Forecast struct {
	Currency string `json:"currency"`
	Weeks    []Week `json:"weeks"`
	// Lowest is the week with the least cash.
	Lowest        int     `json:"lowest"`
	LowestChanged *int    `json:"lowestChanged,omitempty"`
	Minimum       *Amount `json:"minimum,omitempty"`
	// Below is the first day of the first week that ends under the minimum, or under nothing.
	Below        string `json:"below,omitempty"`
	BelowChanged string `json:"belowChanged,omitempty"`
	// Unlikely are invoices that are more than 90 days late. They are not counted.
	Unlikely []Owed `json:"unlikely,omitempty"`
	// Left is what is not in it, in words.
	Left []string `json:"left,omitempty"`
	// BalancesUntil is the day of the oldest newest bank line, so that everybody sees how old it is.
	BalancesUntil string `json:"balancesUntil,omitempty"`
}

func (s *Service) forecast(ctx context.Context, tx *shared.Tx, in forecastInput) (any, error) {
	if in.Weeks == 0 {
		in.Weeks = 13
	}
	if in.Weeks < 1 || in.Weeks > 104 {
		return nil, shared.Refuse("between 1 and 104 weeks")
	}
	b, err := business(ctx, tx)
	if err != nil {
		return nil, err
	}
	accounts, sums, err := s.standing(ctx, tx)
	if err != nil {
		return nil, err
	}
	done := Forecast{Currency: b.Currency, Minimum: b.MinimumCash, Weeks: make([]Week, in.Weeks)}
	if done.Currency == "" && len(accounts) > 0 {
		done.Currency = accounts[0].Books.Currency
	}
	if len(accounts) == 0 {
		done.Left = append(done.Left, "There is no account yet, so this starts at nothing")
	}
	for currency, sum := range sums {
		if currency != done.Currency && sum != 0 {
			done.Left = append(done.Left, "The "+currency+" accounts: "+Amount{sum, currency}.String())
		}
	}
	slices.Sort(done.Left)
	for _, a := range accounts {
		if !a.Private && a.Kind != "loan" && a.Kind != "cash" && a.Until != "" && (done.BalancesUntil == "" || a.Until < done.BalancesUntil) {
			done.BalancesUntil = a.Until
		}
	}
	today, last := s.today(), s.now().AddDate(0, 0, 7*in.Weeks-1).Format(time.DateOnly)
	papers, err := readPapers(ctx, tx, map[string]any{"issued": map[string]any{"set": true}})
	if err != nil {
		return nil, err
	}
	habit, everybody := habits(papers)
	byID := map[string]Paper{}
	expect := func(flow, on string, e Expected) Expected {
		if flow == "out" {
			e.Amount = -e.Amount
		}
		e.On = max(on, today)
		return e
	}
	var plain, changed []Expected
	moved := map[string]changeInput{}
	for _, c := range in.Changes {
		if c.Paper != "" {
			moved[c.Paper] = c
		}
	}
	foreign := map[string]int64{}
	both := func(e Expected) {
		plain = append(plain, e)
		if c, there := moved[e.ID]; there && e.Kind != "repeats" {
			if c.On == "" {
				return
			}
			e.On = c.On
		}
		changed = append(changed, e)
	}
	for _, p := range papers {
		byID[p.ID] = p
		open := p.cents(p.Open)
		if open == 0 || p.State != "open" && p.State != "part" || !slices.Contains([]string{"invoice", "credit", "bill", "receipt"}, p.Kind) {
			continue
		}
		name := strings.TrimSpace(p.PartyName + " " + p.Number)
		if p.Currency != done.Currency {
			if !p.comesIn() {
				open = -open
			}
			foreign[p.Currency] += open
			continue
		}
		due := cmp.Or(p.Due, p.Issued)
		if p.Kind != "invoice" {
			why := "Due on " + due
			if due < today {
				why = "Overdue since " + due
			}
			both(expect("out", due, Expected{Name: name, Amount: open, Kind: p.Kind, ID: p.ID, Why: why, Due: due}))
			continue
		}
		late := daysBetween(due, today)
		if late > 90 {
			done.Unlikely = append(done.Unlikely, Owed{ID: p.ID, Kind: p.Kind, Number: p.Number, Party: p.Party, Name: p.PartyName, Due: due, Open: *p.Open, Late: late, Reminders: len(p.Reminders)})
			continue
		}
		days, known := habit[p.Party]
		why := fmt.Sprintf("Due on %s", due)
		usual := days
		if !known {
			days = everybody
		}
		if known && days > 0 {
			why += fmt.Sprintf(". %s usually pays %s late", cmp.Or(p.PartyName, "This customer"), plural(days, "day", "days"))
		} else if known && days < 0 {
			why += fmt.Sprintf(". %s usually pays %s early", cmp.Or(p.PartyName, "This customer"), plural(-days, "day", "days"))
		}
		on, _ := time.Parse(time.DateOnly, due)
		when := on.AddDate(0, 0, days).Format(time.DateOnly)
		if when < today {
			when = s.now().AddDate(0, 0, 7).Format(time.DateOnly)
			why = "Late since " + due + ". Counted a week from today"
		}
		both(expect("in", when, Expected{Name: name, Amount: open, Kind: "invoice", ID: p.ID, Why: why, Due: due, PaysAfter: usual, Guess: true}))
	}
	for currency, sum := range foreign {
		done.Left = append(done.Left, "Open papers in "+currency+": "+Amount{sum, currency}.String())
	}
	repeats := func(c Commitment, kind string, add func(Expected)) {
		shift := 0
		if t, there := byID[c.Template]; there && t.Kind == "invoice" { // It is written on that day, and paid later.
			shift = cmp.Or(b.PaymentDays, 14)
			if days, known := habit[t.Party]; known {
				shift = max(0, shift+days)
			} else {
				shift = max(0, shift+everybody)
			}
		}
		for on := c.Next; on != "" && (c.Until == "" || on <= c.Until); on = c.step(on) {
			paid := on
			if at, err := time.Parse(time.DateOnly, on); err == nil && shift > 0 {
				paid = at.AddDate(0, 0, shift).Format(time.DateOnly)
			}
			if paid > last {
				break
			}
			if daysBetween(paid, today) > 10 {
				continue // It happened, and no bank line said so.
			}
			add(expect(c.Flow, paid, Expected{Name: c.Name, Amount: c.Amount.Amount, Kind: kind, ID: c.ID, Guess: c.Estimate || shift > 0}))
		}
	}
	every, err := commitments(ctx, tx)
	if err != nil {
		return nil, err
	}
	for _, c := range every {
		if c.Ended {
			continue
		}
		if c.Amount.Currency != done.Currency {
			done.Left = append(done.Left, c.Name+": "+c.Amount.String())
			continue
		}
		repeats(c, "repeats", both)
	}
	for i, c := range in.Changes {
		if c.Paper != "" {
			if _, there := byID[c.Paper]; !there {
				return nil, shared.Refuse("there is no paper with the id %q", c.Paper)
			}
			if c.On != "" {
				if err := day(c.On); err != nil {
					return nil, err
				}
			}
			continue
		}
		c.On = cmp.Or(c.On, today)
		if err := day(c.On); err != nil {
			return nil, err
		}
		if c.Flow != "in" && c.Flow != "out" || c.Amount <= 0 {
			return nil, shared.Refuse("change %d needs flow, in or out, and an amount above 0", i+1)
		}
		repeats(Commitment{Name: c.Name, Flow: c.Flow, Amount: Amount{c.Amount, done.Currency}, Every: cmp.Or(c.Every, "once"), Next: c.On, Until: c.Until}, "change", func(e Expected) { changed = append(changed, e) })
	}
	cash, with := sums[done.Currency], sums[done.Currency]
	low, lowWith := 0, 0
	minimum := int64(0)
	if b.MinimumCash != nil && b.MinimumCash.Currency == done.Currency {
		minimum = b.MinimumCash.Amount
	}
	for i := range done.Weeks {
		w := &done.Weeks[i]
		w.From, w.To = s.now().AddDate(0, 0, 7*i).Format(time.DateOnly), s.now().AddDate(0, 0, 7*i+6).Format(time.DateOnly)
		w.Start, w.Items = cash, []Expected{}
		within := func(e Expected) bool { return e.On >= w.From && e.On <= w.To }
		for _, e := range plain {
			if !within(e) {
				continue
			}
			w.Items = append(w.Items, e)
			if e.Amount > 0 {
				w.In += e.Amount
			} else {
				w.Out -= e.Amount
			}
		}
		slices.SortFunc(w.Items, func(a, b Expected) int {
			return cmp.Or(strings.Compare(a.On, b.On), cmp.Compare(b.Amount, a.Amount), strings.Compare(a.Name, b.Name), strings.Compare(a.ID, b.ID))
		})
		cash += w.In - w.Out
		w.End = cash
		if cash < done.Weeks[low].End {
			low = i
		}
		if cash < minimum && done.Below == "" {
			done.Below = w.From
		}
		if len(in.Changes) == 0 {
			continue
		}
		for _, e := range changed {
			if within(e) {
				with += e.Amount
				if e.Kind == "change" {
					w.Items = append(w.Items, e)
				}
			}
		}
		end := with
		w.Changed = &end
		if end < *done.Weeks[lowWith].Changed {
			lowWith = i
		}
		if end < minimum && done.BelowChanged == "" {
			done.BelowChanged = w.From
		}
	}
	done.Lowest = low
	if len(in.Changes) > 0 {
		done.LowestChanged = &lowWith
	}
	return done, nil
}
