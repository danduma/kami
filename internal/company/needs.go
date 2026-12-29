package company

import (
	"cmp"
	"context"
	"slices"
	"time"

	"kami/internal/shared"
)

// Need is what waits for the owner in one part of the business.
type Need struct {
	// What is cases, bills, late, lines, cash or programs.
	What  string `json:"what"`
	App   string `json:"app"`
	Count int    `json:"count"`
	// First is the day of the most urgent one; for cash the first day of the week that is too low.
	First string   `json:"first,omitempty"`
	IDs   []string `json:"ids,omitempty"` // The most urgent first, at most 20.
}

const (
	billsAhead  = 3  // days before a bill is due
	lateAfter   = 3  // days until an unpaid invoice counts as late
	unlikely    = 90 // days after which nobody expects the money, as in the forecast
	cashAhead   = 4  // weeks
	needsListed = 20
)

func (s *Service) needCommands() []shared.Command {
	return []shared.Command{command("needs", "What waits for the owner now, the most urgent first: cases (customers to answer by the next working day), bills (due within three days), late (invoices without money and without a reminder for a week), lines (bank lines with a question) cash (a week soon that goes below the limit) and programs (a connected program that could not be read, so its records are old). Empty on a quiet day.",
		`{}`, true, s.needs)}
}

func (s *Service) needs(ctx context.Context, tx *shared.Tx, _ struct{}) (any, error) {
	set, err := tx.All(ctx, "areas", nil)
	if err != nil {
		return nil, err
	}
	here := map[string]bool{} // What another program takes care of is its own business.
	for _, r := range set {
		var home Home
		if err := r.Read(&home); err != nil {
			return nil, err
		}
		here[r.ID] = home.State == "on" && home.Home != "outside"
	}
	all := []Need{}
	add := func(what, app string, found []due) {
		if len(found) == 0 {
			return
		}
		slices.SortFunc(found, func(a, b due) int { return cmp.Or(cmp.Compare(a.on, b.on), cmp.Compare(a.id, b.id)) })
		n := Need{What: what, App: app, Count: len(found), First: found[0].on}
		for _, one := range found[:min(len(found), needsListed)] {
			n.IDs = append(n.IDs, one.id)
		}
		all = append(all, n)
	}
	if here["support"] {
		found, err := s.unanswered(ctx, tx)
		if err != nil {
			return nil, err
		}
		add("cases", "support", found)
	}
	if here["money"] || here["invoices"] {
		papers, err := readPapers(ctx, tx, map[string]any{"state": map[string]any{"in": []any{"open", "part"}}})
		if err != nil {
			return nil, err
		}
		var bills, late []due
		for _, p := range papers {
			if p.cents(p.Open) == 0 || p.Due == "" || p.From.outside() {
				continue
			}
			days := daysBetween(p.Due, s.today())
			switch {
			case p.Kind == "bill" && days >= -billsAhead:
				bills = append(bills, due{p.ID, p.Due})
			case p.Kind == "invoice" && days > lateAfter && days <= unlikely && (len(p.Reminders) == 0 || daysBetween(p.Reminders[len(p.Reminders)-1].On, s.today()) >= remindAgain):
				late = append(late, due{p.ID, p.Due})
			}
		}
		add("bills", "invoices", bills)
		add("late", "invoices", late)
	}
	if here["money"] {
		records, err := tx.All(ctx, "movements", map[string]any{"state": "question"})
		if err != nil {
			return nil, err
		}
		var lines []due
		for _, r := range records {
			var m Movement
			if err := r.Read(&m); err != nil {
				return nil, err
			}
			lines = append(lines, due{r.ID, m.Day})
		}
		add("lines", "money", lines)
		out, err := s.forecast(ctx, tx, forecastInput{Weeks: cashAhead})
		if err != nil {
			return nil, err
		}
		// Without a bank line nobody knows how much there is.
		if f := out.(Forecast); f.Below != "" && f.BalancesUntil != "" {
			all = append(all, Need{What: "cash", App: "money", Count: 1, First: f.Below})
		}
	}
	copies, err := tx.All(ctx, "copies", map[string]any{"problem": map[string]any{"set": true}})
	if err != nil {
		return nil, err
	}
	var broken []due
	for _, r := range copies {
		var c copyState
		if err := r.Read(&c); err != nil {
			return nil, err
		}
		if len(c.How) == 0 { // Nothing comes from there any more.
			continue
		}
		on := ""
		if at, err := time.Parse(time.RFC3339, c.At); err == nil {
			on = at.In(s.now().Location()).Format(time.DateOnly)
		}
		if on == s.today() { // It was read today, and will be again.
			continue
		}
		broken = append(broken, due{r.ID, on})
	}
	add("programs", "company", broken)
	return map[string]any{"needs": all}, nil
}

type due struct{ id, on string }

// unanswered are the cases that somebody has to answer by the next working day.
func (s *Service) unanswered(ctx context.Context, tx *shared.Tx) ([]due, error) {
	records, err := tx.All(ctx, "cases", map[string]any{"state": map[string]any{"in": []any{"new", "working"}}})
	if err != nil {
		return nil, err
	}
	var found []due
	next := s.now().AddDate(0, 0, 1)
	for next.Weekday() == time.Saturday || next.Weekday() == time.Sunday { // Friday looks at the weekend too.
		next = next.AddDate(0, 0, 1)
	}
	soon := next.Format(time.DateOnly)
	for _, r := range records {
		var c struct{ Due, ReceivedAt string }
		if err := r.Read(&c); err != nil {
			return nil, err
		}
		day := func(at string) string {
			when, err := time.Parse(time.RFC3339, at)
			if err != nil {
				return ""
			}
			return when.In(s.now().Location()).Format(time.DateOnly)
		}
		until := day(c.Due)
		if came := day(c.ReceivedAt); until == "" && came != "" { // A day is long enough without a deadline.
			until = came
		}
		if until != "" && until <= soon {
			found = append(found, due{r.ID, until})
		}
	}
	return found, nil
}
