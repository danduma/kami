package company

import (
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"

	"kami/internal/shared"
)

//go:embed charts.json
var chartsFile []byte

// plan is a chart of accounts: the numbers that accountants of a country expect.
type plan struct {
	Name    string   `json:"name"`
	For     []string `json:"for"` // Countries where it is the usual one.
	Numbers map[string]string
	// Ranges say where an account without a number of its own begins.
	Ranges map[string]string
}

var plans = sync.OnceValues(func() (all struct {
	Plans map[string]plan              `json:"plans"`
	Names map[string]map[string]string `json:"names"`
}, err error) {
	err = json.Unmarshal(chartsFile, &all)
	return all, err
})

// LedgerAccount is an account of the ledger. Its id stays when it gets another number.
type LedgerAccount struct {
	ID       string `json:"-"`
	Number   string `json:"number"`
	Name     string `json:"name"`
	Type     string `json:"type"`               // asset, liability, equity, income or cost
	Group    string `json:"group"`              // What it is on the balance sheet.
	Category string `json:"category,omitempty"` // The category that it stands for.
	Account  string `json:"account,omitempty"`  // The bank account that it stands for.
}

// The accounts that every ledger has.
const (
	receivable = "receivable"
	payable    = "payable"
	transit    = "transit"
	unseen     = "unseen"
	suspense   = "suspense"
	opening    = "opening"
	gain       = "exchange-gain"
	loss       = "exchange-loss"
	uncosted   = "cost"
)

var fixed = map[string][2]string{
	receivable: {"asset", "receivable"}, payable: {"liability", "payable"}, transit: {"asset", "transit"}, unseen: {"asset", "transit"},
	suspense: {"asset", "suspense"}, opening: {"equity", "own"}, gain: {"income", ""}, loss: {"cost", ""}, uncosted: {"cost", ""},
}

// typeOf says what kind of account a category is.
func typeOf(kind string) (typ, group string) {
	switch kind {
	case "income":
		return "income", ""
	case "tax":
		return "liability", "tax"
	case "loan":
		return "liability", "loan"
	case "own":
		return "equity", "own"
	}
	return "cost", ""
}

// chart finds the accounts of the ledger, and makes those that are needed first now.
type chart struct {
	plan       plan
	names      map[string]map[string]string
	language   string
	all        map[string]LedgerAccount
	fresh      map[string]bool
	numbers    map[string]bool
	categories map[string]category
	accounts   map[string]Account
	transfers  map[string]string // The account of each bank line.
}

func (s *Service) chart(ctx context.Context, tx *shared.Tx, b Business) (*chart, error) {
	known, err := plans()
	if err != nil {
		return nil, err
	}
	c := &chart{plan: known.Plans[cmp.Or(b.Chart, "general")], names: known.Names, language: b.Language, all: map[string]LedgerAccount{}, fresh: map[string]bool{}, numbers: map[string]bool{}, accounts: map[string]Account{}}
	if c.categories, err = s.categories(ctx, tx); err != nil {
		return nil, err
	}
	records, err := tx.All(ctx, "accounts", nil)
	if err != nil {
		return nil, err
	}
	for _, r := range records {
		var a Account
		if err := r.Read(&a); err != nil {
			return nil, err
		}
		a.ID = r.ID
		c.accounts[a.ID] = a
	}
	if records, err = tx.All(ctx, "chart", nil); err != nil {
		return nil, err
	}
	for _, r := range records {
		var a LedgerAccount
		if err := r.Read(&a); err != nil {
			return nil, err
		}
		a.ID = r.ID
		c.all[a.ID], c.numbers[a.Number] = a, true
	}
	return c, nil
}

// add makes an account, with the number of the chart or the next one that is free there.
func (c *chart) add(a LedgerAccount, number, space string) string {
	if at := c.plan.Numbers[a.ID]; number == "" {
		number = at
	}
	if number == "" || c.numbers[number] {
		at := cmp.Or(c.plan.Ranges[space], c.plan.Ranges[a.Type])
		n, _ := strconv.Atoi(at)
		for number = at; c.numbers[number]; number = fmt.Sprintf("%0*d", len(at), n) {
			n++
		}
	}
	a.Number = number
	c.all[a.ID], c.fresh[a.ID], c.numbers[number] = a, true, true
	return a.ID
}

func (c *chart) system(id string) string {
	if _, there := c.all[id]; there {
		return id
	}
	is := fixed[id]
	return c.add(LedgerAccount{ID: id, Name: usualCategory{Name: c.names[id]}.in(c.language), Type: is[0], Group: is[1]}, "", id)
}

// bank is the account for a bank account, a till, a card or a loan.
func (c *chart) bank(id string) string {
	key := "bank-" + id
	if _, there := c.all[key]; there {
		return key
	}
	a, typ, group := c.accounts[id], "asset", "bank"
	if a.Kind == "loan" {
		typ, group = "liability", "loan"
	}
	return c.add(LedgerAccount{ID: key, Name: cmp.Or(a.Name, id), Type: typ, Group: group, Account: id}, "", cmp.Or(a.Kind, "bank"))
}

// tax is the account of what was collected (out) or paid (in), one for each rate.
func (c *chart) tax(way string, rate float64) string {
	at := strconv.FormatFloat(rate, 'f', -1, 64)
	key := "tax-" + way + "-" + at
	if _, there := c.all[key]; there {
		return key
	}
	return c.add(LedgerAccount{ID: key, Name: usualCategory{Name: c.names["tax-"+way]}.in(c.language) + " " + at + "%", Type: "liability", Group: "tax"}, "", "tax-"+way)
}

// of is the account of a category. Income has one for each tax rate, as accountants want it.
func (c *chart) of(id, kind string, rate float64) string {
	is := c.categories[id]
	if is.Kind == "transfer" {
		return c.system(transit)
	}
	typ, group := typeOf(is.Kind)
	name, key, suffix := cmp.Or(is.Name, id), "category-"+id, ""
	if typ == "income" {
		switch {
		case rate > 0:
			suffix = strconv.FormatFloat(rate, 'f', -1, 64)
			name += " " + suffix + "%"
		case slices.Contains([]string{"zero", "exempt", "reverse-charge", "export", "intra-community"}, kind):
			suffix = kind
			name += " (" + usualCategory{Name: c.names[kind]}.in(c.language) + ")"
		}
		if suffix != "" {
			key += "-" + suffix
		}
	}
	if _, there := c.all[key]; there {
		return key
	}
	number := is.Number
	if suffix != "" && c.plan.Numbers[key] != "" {
		number = c.plan.Numbers[key]
	}
	return c.add(LedgerAccount{ID: key, Name: name, Type: typ, Group: group, Category: id}, number, cmp.Or(is.Kind, "cost"))
}

// find takes the id or the number of an account.
func (c *chart) find(name string) (string, error) {
	name = strings.TrimSpace(name)
	if _, there := c.all[name]; there {
		return name, nil
	}
	for id, a := range c.all {
		if a.Number == name {
			return id, nil
		}
	}
	return "", shared.Refuse("the ledger has no account %q. books with the name trial lists them, and ledger.account makes one", name)
}

// keep writes the accounts that are new.
func (c *chart) keep(ctx context.Context, tx *shared.Tx) error {
	for _, id := range slices.Sorted(maps.Keys(c.fresh)) {
		a := c.all[id]
		if _, err := tx.Put(ctx, "chart", id, map[string]any{"number": a.Number, "name": a.Name, "type": a.Type, "group": orNil(a.Group), "category": orNil(a.Category), "account": orNil(a.Account)}); err != nil {
			return err
		}
	}
	return nil
}
