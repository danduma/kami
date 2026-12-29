package company

import (
	"context"
	_ "embed"
	"encoding/json"
	"strings"
	"sync"

	"kami/internal/company/invoice"
	"kami/internal/shared"
)

//go:embed categories.json
var categoriesFile []byte

type usualCategory struct {
	ID      string            `json:"id"`
	Kind    string            `json:"kind"`
	Taxed   bool              `json:"taxed"`
	Receipt bool              `json:"receipt"`
	Name    map[string]string `json:"name"`
}

var usualCategories = sync.OnceValues(func() ([]usualCategory, error) {
	var all []usualCategory
	err := json.Unmarshal(categoriesFile, &all)
	return all, err
})

// in gives the name in a language of Kami, or in English.
func (c usualCategory) in(language string) string {
	language = strings.ReplaceAll(language, "_", "-")
	short := strings.ToLower(strings.SplitN(language, "-", 2)[0])
	if short == "zh" {
		short = "zh-CN"
		for _, traditional := range []string{"tw", "hk", "mo", "hant"} {
			if strings.Contains(strings.ToLower(language), "-"+traditional) {
				short = "zh-TW"
			}
		}
	}
	if name := c.Name[short]; name != "" {
		return name
	}
	return c.Name["en"]
}

// seedCategories gives a business its first categories, in its language. The owner renames,
// adds and archives them like everything else.
func seedCategories(ctx context.Context, tx *shared.Tx) error {
	there, err := tx.All(ctx, "categories", nil)
	if err != nil || len(there) > 0 {
		return err
	}
	b, err := business(ctx, tx)
	if err != nil {
		return err
	}
	all, err := usualCategories()
	if err != nil {
		return err
	}
	for _, c := range all {
		set := map[string]any{"name": c.in(b.Language), "kind": c.Kind}
		if c.Receipt {
			set["receipt"] = true
		}
		if c.Taxed && b.TaxRate != nil && !b.SmallBusiness {
			set["taxRate"] = *b.TaxRate
		}
		if _, err := tx.Put(ctx, "categories", c.ID, set); err != nil {
			return err
		}
	}
	return nil
}

// Rules of the business's country for invoices, and whether an invoice that Kami writes counts
// there today.
type Rules struct {
	invoice.Country
	Known  bool `json:"known"`
	Counts bool `json:"counts"`
}

func (s *Service) rules(country string) Rules {
	is, known := invoice.CountryOf(country)
	return Rules{is, known, !known || is.Needs == "none" && (is.From == "" || s.today() < is.From)}
}
