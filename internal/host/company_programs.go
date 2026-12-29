package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"

	"kami/harness/clock"
	"kami/internal/company"
	"kami/internal/connectors"
	"kami/internal/shared"
)

// followPrograms keeps the records of connected accounts in the company up to date: after an
// account was read, and after an area changed its home. It returns when ctx ends.
func (d *companyDesk) followPrograms(ctx context.Context) {
	d.look()
	for {
		select {
		case <-ctx.Done():
			return
		case release := <-d.looking:
			if err := d.copyPrograms(ctx); err != nil && ctx.Err() == nil {
				slog.Error("copy the records of connected accounts", "error", err)
			}
			release()
		}
	}
}

// look asks for another look. It never waits, so it may be called while something is saved.
func (d *companyDesk) look() {
	release := clock.Hold()
	select {
	case d.looking <- release:
	default: // One is waiting already and sees this too.
		release()
	}
}

// useAccounts reads the records from the connected accounts.
func (d *companyDesk) useAccounts(accounts *connectors.Service) {
	d.Read = func(ctx context.Context, connection, collection string, after int64, most int) ([]company.Outside, error) {
		kept, err := accounts.Records(ctx, connection, collection, after, most)
		if err != nil {
			return nil, err
		}
		found := make([]company.Outside, 0, len(kept))
		for _, k := range kept {
			o := company.Outside{ID: k.Item, Collection: k.Collection, Title: k.Title, Link: k.URL, Changed: k.Changed, Gone: k.Gone}
			if err := json.Unmarshal(k.Value, &o.Value); err != nil {
				return nil, fmt.Errorf("the record %s: %w", k.Item, err)
			}
			found = append(found, o)
		}
		return found, nil
	}
	accounts.UseRecords(func(connectors.Connection) { d.look() })
}

// aProgram is a connected account that has records of the business.
type aProgram struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Gives are the collections that its records belong to.
	Gives []string `json:"gives"`
	Bank  bool     `json:"bank,omitempty"`
	// Problem says why Kami could not read it, or why its records did not fit.
	Problem string `json:"problem,omitempty"`
}

func (d *companyDesk) programs() ([]aProgram, error) {
	found := []aProgram{}
	if d.accounts == nil {
		return found, nil
	}
	gives, err := d.accounts.Recording()
	if err != nil || len(gives) == 0 {
		return found, err
	}
	list, err := d.accounts.List()
	if err != nil {
		return found, err
	}
	for _, c := range list {
		if len(gives[c.ID]) == 0 {
			continue
		}
		p := aProgram{ID: c.ID, Name: c.Name, Gives: gives[c.ID], Bank: d.accounts.IsBank(c), Problem: c.Error}
		for _, source := range c.Indexed {
			if p.Problem == "" {
				p.Problem = source.Error
			}
		}
		found = append(found, p)
	}
	return found, nil
}

func (d *companyDesk) copyPrograms(ctx context.Context) error {
	if !d.Exists() {
		return nil
	}
	programs, err := d.programs()
	if err != nil {
		return err
	}
	var all error
	for _, p := range programs {
		used, err := d.Mirror(ctx, company.Program{Connection: p.ID, Name: p.Name, Bank: p.Bank, Problem: p.Problem})
		all = errors.Join(all, err)
		if len(used) == 0 || err != nil {
			continue
		}
		// The owner chose this account, so what it takes is read, also if it was not to be searched.
		if err := d.accounts.KeepRecords(ctx, p.ID, slices.Sorted(maps.Keys(used))); err != nil && ctx.Err() == nil {
			all = errors.Join(all, fmt.Errorf("%s: %w", p.Name, err))
		}
	}
	return all
}

// heardOf looks again when the owner chose where an area lives.
func (d *companyDesk) heardOf(change shared.Change) {
	if change.Name == company.Name && slices.Contains(change.Collections, "areas") {
		d.look()
	}
}
