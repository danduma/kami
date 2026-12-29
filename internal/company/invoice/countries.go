package invoice

import (
	_ "embed"
	"encoding/json"
	"slices"
	"strings"
	"sync"
)

//go:embed countries.json
var countriesFile []byte

// Country is what the authorities of a country say about invoices, on the day it was checked.
type Country struct {
	Country string `json:"country"`
	Name    string `json:"name"`
	// Needs is none, program (one that the state approved), platform (the invoice goes through
	// the state or a network) or both.
	Needs string `json:"needs"`
	// From is when more is needed than today, or "".
	From      string    `json:"from,omitempty"`
	About     string    `json:"about"`
	KeepYears int       `json:"keepYears,omitempty"`
	Rates     []float64 `json:"rates,omitempty"` // The usual one first.
	SmallNote string    `json:"smallNote,omitempty"`
	Sources   []string  `json:"sources"` // Pages of the authorities.
	Checked   string    `json:"checked"`
}

var countries = sync.OnceValue(func() []Country {
	var all []Country
	if err := json.Unmarshal(countriesFile, &all); err != nil {
		panic(err) // A test reads it.
	}
	return all
})

// CountryOf finds the rules by the two letters of a country. An unlisted country works too, but
// nobody has checked its rules.
func CountryOf(code string) (Country, bool) {
	all := countries()
	at := slices.IndexFunc(all, func(c Country) bool { return strings.EqualFold(c.Country, code) })
	if at < 0 {
		return Country{}, false
	}
	return all[at], true
}
