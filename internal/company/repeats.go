package company

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"kami/internal/shared"
)

// Commitment is something that repeats: rent, wages, a tax date, an invoice.
type Commitment struct {
	ID       string `json:"-"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Flow     string `json:"flow"`
	Amount   Amount `json:"amount"`
	Every    string `json:"every"`
	Next     string `json:"next"`
	Until    string `json:"until"`
	MonthDay int    `json:"monthDay"`
	Party    string `json:"party"`
	Account  string `json:"account"`
	Category string `json:"category"`
	Template string `json:"template"`
	Estimate bool   `json:"estimate"`
	Ended    bool   `json:"ended"`
}

func commitment(ctx context.Context, tx *shared.Tx, id string) (Commitment, error) {
	c := Commitment{}
	r, err := tx.Get(ctx, "commitments", id)
	if err != nil {
		return c, shared.Refuse("there is nothing that repeats with the id %q", id)
	}
	err = r.Read(&c)
	c.ID = id
	return c, err
}

func commitments(ctx context.Context, tx *shared.Tx) ([]Commitment, error) {
	records, err := tx.All(ctx, "commitments", nil)
	if err != nil {
		return nil, err
	}
	all := make([]Commitment, len(records))
	for i, r := range records {
		if err := r.Read(&all[i]); err != nil {
			return nil, err
		}
		all[i].ID = r.ID
	}
	slices.SortFunc(all, func(a, b Commitment) int { return cmp.Or(strings.Compare(a.Next, b.Next), strings.Compare(a.ID, b.ID)) })
	return all, nil
}

// step gives the date after this one. What falls on the 31st is on the last day of a shorter
// month, and on the 31st again after it.
func (c Commitment) step(from string) string {
	on, err := time.Parse(time.DateOnly, from)
	if err != nil {
		return ""
	}
	months := map[string]int{"month": 1, "quarter": 3, "year": 12}[c.Every]
	if c.Every == "week" {
		return on.AddDate(0, 0, 7).Format(time.DateOnly)
	}
	if months == 0 {
		return ""
	}
	first := time.Date(on.Year(), on.Month()+time.Month(months), 1, 0, 0, 0, 0, time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	want := on.Day()
	if on.AddDate(0, 0, 1).Day() == 1 {
		want = max(want, c.MonthDay)
	}
	return first.AddDate(0, 0, min(want, last)-1).Format(time.DateOnly)
}

// advance moves what repeats past the day on which it happened. It may have happened a few days
// early.
func advance(ctx context.Context, tx *shared.Tx, id, on string) error {
	c, err := commitment(ctx, tx, id)
	if err != nil {
		return err
	}
	if c.Ended {
		return nil
	}
	early := 10
	if c.Every == "week" {
		early = 3
	}
	if daysBetween(on, c.Next) > early {
		return nil // It belongs to the time before.
	}
	set := map[string]any{}
	if d, err := time.Parse(time.DateOnly, c.Next); err == nil && d.Day() > 28 && c.MonthDay == 0 {
		c.MonthDay = d.Day()
		set["monthDay"] = c.MonthDay
	}
	next := c.step(c.Next)
	for next != "" && next <= on {
		next = c.step(next)
	}
	if next == "" || c.Until != "" && next > c.Until {
		set["ended"] = true
	} else {
		set["next"] = next
	}
	_, err = tx.Put(ctx, "commitments", id, set)
	return err
}
