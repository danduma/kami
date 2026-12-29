package shared

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Definition says what the records of one collection hold. Apps draw their forms, lists and
// filters from it, and Kami reads it to know what there is.
//
// There are two layers. Kami's own comes with a version of Kami. The owner's is saved beside
// it, so an update of Kami leaves it alone: it adds fields and whole collections, and can
// rename, hide or add choices to a field of Kami's.
type Definition struct {
	Collection string  `json:"collection"`
	Title      string  `json:"title,omitempty"`
	About      string  `json:"about,omitempty"` // For Kami, in one line.
	Fields     []Field `json:"fields"`
	// Only commands write the fields named here, or with "*" the whole collection.
	Commands []string `json:"commands,omitempty"`
	// Once the field Locked is filled in, only commands change the record, except for Open.
	Locked string   `json:"locked,omitempty"`
	Open   []string `json:"open,omitempty"`
}

// Field is one thing a record holds. The kinds are in Kinds.
type Field struct {
	Name    string   `json:"name"`
	Title   string   `json:"title,omitempty"`
	About   string   `json:"about,omitempty"`
	Kind    string   `json:"kind,omitempty"`
	Many    bool     `json:"many,omitempty"` // A list of this kind.
	Choices []Choice `json:"choices,omitempty"`
	To      string   `json:"to,omitempty"` // The collection a link points to.
	Fields  []Field  `json:"fields,omitempty"`
	Needed  bool     `json:"needed,omitempty"`
	Search  bool     `json:"search,omitempty"` // Its words are found by a search.
	Sort    bool     `json:"sort,omitempty"`   // Has an index, for sorting, filtering and adding up.
	Hidden  bool     `json:"hidden,omitempty"` // Taken away. What it holds stays.
	Place   string   `json:"place,omitempty"`  // Where apps show it: list, form (default), or more.
	Own     bool     `json:"own,omitempty"`    // The owner's. Set when it is read, never saved.
}

type Choice struct {
	ID    string `json:"id"`
	Title string `json:"title,omitempty"`
}

// Kinds of a field. An amount is {"amount": whole cents, "currency": "EUR"}, a date is
// 2026-12-30, a time is RFC 3339, a file is {"file": its number in the database, "name", "mime"},
// a group holds the Fields named in it.
var Kinds = []string{"text", "number", "amount", "date", "time", "yesno", "choice", "link", "file", "group"}

var (
	collectionName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	fieldName      = regexp.MustCompile(`^[a-z][A-Za-z0-9_]{0,39}$`)
	currencyCode   = regexp.MustCompile(`^[A-Z]{3}$`)
	reserved       = []string{"records", "changes", "definitions", "runs", "files", "search", "meta", "sqlite_master", "sqlite_schema", "sqlite_sequence"}
	reservedFields = []string{"id", "extra", "from", "known", "value", "updated_at"} // Every record can have extra, from and known.
)

// from says where a record is right that came from another program: the connected account, its
// number there, and the fields that are that program's. left is the day since when it is not any more.
// known are the numbers in other programs of a record that is right here.
var origins = map[string]Field{
	"from": {Name: "from", Kind: "group", Fields: []Field{{Name: "connection", Kind: "text", Needed: true}, {Name: "id", Kind: "text", Needed: true}, {Name: "link", Kind: "text"}, {Name: "read", Kind: "text"},
		{Name: "fields", Kind: "text", Many: true}, {Name: "left", Kind: "date"}}},
	"known": {Name: "known", Kind: "group", Many: true, Fields: []Field{{Name: "connection", Kind: "text", Needed: true}, {Name: "id", Kind: "text", Needed: true}}},
}

// Fit sorts what another program says into what the fields here take and why the rest does not fit.
func (d Definition) Fit(value map[string]json.RawMessage) (fits map[string]json.RawMessage, rest map[string]string) {
	fits, rest = map[string]json.RawMessage{}, map[string]string{}
	for name, v := range value {
		f, known := d.field(name)
		if isNull(v) {
			continue
		}
		if !known {
			rest[name] = "is no field here"
		} else if why := f.fits(v); why != "" {
			rest[name] = why
		} else {
			fits[name] = v
		}
	}
	return fits, rest
}

func (d Definition) field(name string) (Field, bool) {
	at := slices.IndexFunc(d.Fields, func(f Field) bool { return f.Name == name })
	if at < 0 {
		return Field{}, false
	}
	return d.Fields[at], true
}

// check refuses a definition that could not be kept. The layer of the owner may name a field
// of Kami's without a kind, to change only how it looks.
func (d Definition) check(base *Definition) error {
	if !collectionName.MatchString(d.Collection) || slices.Contains(reserved, d.Collection) || strings.HasPrefix(d.Collection, "sqlite") || strings.HasPrefix(d.Collection, "search_") {
		return invalid(d.Collection, "", "", "the name of a collection has small letters, digits and _, such as machines")
	}
	return checkFields(d.Collection, d.Fields, base, true)
}

func checkFields(collection string, fields []Field, base *Definition, top bool) error {
	seen := map[string]bool{}
	for _, f := range fields {
		bad := func(why string) error { return invalid(collection, "", f.Name, why) }
		if !fieldName.MatchString(f.Name) || top && slices.Contains(reservedFields, f.Name) {
			return bad("the name of a field starts with a small letter and has letters and digits, such as paperWeight")
		}
		if seen[f.Name] {
			return bad("this field is there twice")
		}
		seen[f.Name] = true
		if f.Kind == "" {
			if base != nil {
				if _, there := base.field(f.Name); there {
					continue
				}
			}
			return bad("it needs a kind: " + strings.Join(Kinds, ", "))
		}
		if !slices.Contains(Kinds, f.Kind) {
			return bad("the kind is one of " + strings.Join(Kinds, ", "))
		}
		if f.Kind == "choice" && len(f.Choices) == 0 {
			return bad("it needs choices")
		}
		if f.Kind == "link" && !collectionName.MatchString(f.To) {
			return bad("to names the collection it links to")
		}
		if f.Kind == "group" {
			if err := checkFields(collection, f.Fields, nil, false); err != nil {
				return err
			}
		}
	}
	return nil
}

// over is what apps see: Kami's layer with the owner's on top.
func over(base, own *Definition) Definition {
	if base == nil {
		whole := *own
		whole.Fields = slices.Clone(own.Fields)
		for i := range whole.Fields {
			whole.Fields[i].Own = true
		}
		return whole
	}
	whole := *base
	whole.Fields = slices.Clone(base.Fields)
	if own == nil {
		return whole
	}
	whole.Title = cmp.Or(own.Title, base.Title)
	for _, f := range own.Fields {
		at := slices.IndexFunc(whole.Fields, func(is Field) bool { return is.Name == f.Name })
		if at < 0 {
			f.Own = true
			whole.Fields = append(whole.Fields, f)
			continue
		}
		is := whole.Fields[at]
		is.Title, is.Place, is.Hidden = cmp.Or(f.Title, is.Title), cmp.Or(f.Place, is.Place), f.Hidden
		is.Choices = slices.Clone(is.Choices)
		for _, choice := range f.Choices {
			if n := slices.IndexFunc(is.Choices, func(c Choice) bool { return c.ID == choice.ID }); n >= 0 {
				is.Choices[n].Title = cmp.Or(choice.Title, is.Choices[n].Title)
			} else {
				is.Choices = append(is.Choices, choice)
			}
		}
		whole.Fields[at] = is
	}
	return whole
}

func isNull(raw json.RawMessage) bool { return string(raw) == "null" || len(raw) == 0 }

// fits says why a value cannot be kept in this field, in words for whoever wrote it.
func (f Field) fits(raw json.RawMessage) string {
	if f.Many {
		var list []json.RawMessage
		if json.Unmarshal(raw, &list) != nil {
			return "expects a list"
		}
		one := f
		one.Many = false
		for i, item := range list {
			if why := one.fits(item); why != "" {
				return fmt.Sprintf("line %d: %s", i+1, why)
			}
		}
		return ""
	}
	text := func() (string, bool) {
		var v string
		return v, json.Unmarshal(raw, &v) == nil && !isNull(raw)
	}
	switch f.Kind {
	case "text":
		if _, ok := text(); !ok {
			return "expects a text"
		}
	case "link":
		if v, ok := text(); !ok || v == "" {
			return "expects the id of a record in " + f.To
		}
	case "number":
		var v float64
		if isNull(raw) || json.Unmarshal(raw, &v) != nil {
			return "expects a number"
		}
	case "yesno":
		var v bool
		if isNull(raw) || json.Unmarshal(raw, &v) != nil {
			return "expects true or false"
		}
	case "date":
		v, ok := text()
		if _, err := time.Parse(time.DateOnly, v); !ok || err != nil {
			return "expects a date such as 2026-12-30"
		}
	case "time":
		v, ok := text()
		if _, err := time.Parse(time.RFC3339, v); !ok || err != nil {
			return "expects a time such as 2026-12-30T09:00:00Z"
		}
	case "choice":
		v, ok := text()
		if !ok || !slices.ContainsFunc(f.Choices, func(c Choice) bool { return c.ID == v }) {
			ids := make([]string, len(f.Choices))
			for i, c := range f.Choices {
				ids[i] = c.ID
			}
			return "is one of " + strings.Join(ids, ", ")
		}
	case "amount":
		var v struct {
			Amount   *float64 `json:"amount"`
			Currency string   `json:"currency"`
		}
		if json.Unmarshal(raw, &v) != nil || v.Amount == nil || *v.Amount != math.Trunc(*v.Amount) || math.Abs(*v.Amount) > 1<<53 || !currencyCode.MatchString(v.Currency) {
			return `expects whole cents and a currency, such as {"amount": 1250, "currency": "EUR"} for 12.50`
		}
	case "file":
		var v struct {
			File string `json:"file"`
		}
		if json.Unmarshal(raw, &v) != nil || !fileNumber.MatchString(v.File) {
			return "expects a file that was saved in this database"
		}
	case "group":
		var v map[string]json.RawMessage
		if json.Unmarshal(raw, &v) != nil || v == nil {
			return "expects several values together"
		}
		for _, part := range f.Fields {
			value, there := v[part.Name]
			if !there || isNull(value) {
				if part.Needed {
					return part.Name + " is missing"
				}
				continue
			}
			if why := part.fits(value); why != "" {
				return part.Name + " " + why
			}
		}
	}
	return ""
}

// column is the SQL expression that filters, sorts and adds up a field. The name was checked.
func (f Field) column() string {
	if f.Kind == "amount" {
		return "json_extract(value,'$." + f.Name + ".amount')"
	}
	return "json_extract(value,'$." + f.Name + "')"
}
