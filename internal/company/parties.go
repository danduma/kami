package company

import (
	"cmp"
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strings"

	"kami/internal/shared"
)

// links are the fields that point to a party.
func links(d *shared.Database, to string) map[string][]string {
	found := map[string][]string{}
	for _, definition := range d.Definitions() {
		for _, f := range definition.Fields {
			if f.Kind == "link" && f.To == to && f.Name != "joinedInto" && !f.Many {
				found[definition.Collection] = append(found[definition.Collection], f.Name)
			}
		}
	}
	return found
}

type moved struct {
	Collection string `json:"collection"`
	ID         string `json:"id"`
	Field      string `json:"field"`
}

func partyCommands() []shared.Command {
	return []shared.Command{
		command("party.join", "Two records are the same customer: everything of the second belongs to the first from then on. party.split takes it back.",
			`{"keep":"id","join":"id"}`, false, joinParties),
		command("party.split", "Takes a party.join back.", `{"id":"the joined id"}`, false, splitParty),
		command("party.twins", "Customers that are probably the same: equal mail, tax number, phone, IBAN or name.", `{}`, true, twins),
	}
}

func joinParties(ctx context.Context, tx *shared.Tx, in struct{ Keep, Join string }) (any, error) {
	if in.Keep == in.Join {
		return nil, shared.Refuse("these are the same record")
	}
	keep, err := party(ctx, tx, in.Keep)
	if err != nil {
		return nil, err
	}
	join, err := party(ctx, tx, in.Join)
	if err != nil {
		return nil, err
	}
	if keep.JoinedInto != "" || join.JoinedInto != "" {
		return nil, shared.Refuse("one of them is already joined with another")
	}
	var changed []moved
	for collection, fields := range links(tx.Database, "parties") {
		for _, field := range fields {
			records, err := tx.All(ctx, collection, map[string]any{field: in.Join})
			if err != nil {
				return nil, err
			}
			for _, r := range records {
				if _, err := tx.Put(ctx, collection, r.ID, map[string]any{field: in.Keep}); err != nil {
					return nil, err
				}
				changed = append(changed, moved{collection, r.ID, field})
			}
		}
	}
	// What only the second one had is filled in. What both have stays as the first has it.
	first, second, added := map[string]json.RawMessage{}, map[string]json.RawMessage{}, map[string]json.RawMessage{}
	a, _ := tx.Get(ctx, "parties", in.Keep)
	b, _ := tx.Get(ctx, "parties", in.Join)
	if err := cmp.Or(a.Read(&first), b.Read(&second)); err != nil {
		return nil, err
	}
	before := map[string]json.RawMessage{}
	for name, v := range second {
		is, there := first[name]
		var one, two []json.RawMessage
		switch {
		case name == "extra" || name == "from" || name == "archived":
			continue
		case !there:
			added[name] = v
		case json.Unmarshal(is, &one) == nil && json.Unmarshal(v, &two) == nil && one != nil: // Both mail addresses.
			for _, item := range two {
				if !slices.ContainsFunc(one, func(o json.RawMessage) bool { return strings.EqualFold(string(o), string(item)) }) {
					one = append(one, item)
				}
			}
			added[name], _ = json.Marshal(one)
		default:
			continue
		}
		before[name] = is // nil when it was not there
	}
	if len(added) > 0 {
		if _, err := tx.Put(ctx, "parties", in.Keep, added); err != nil {
			return nil, err
		}
	}
	_, err = tx.Put(ctx, "parties", in.Join, map[string]any{"archived": true, "joinedInto": in.Keep, "joined": map[string]any{"moved": changed, "before": before, "archived": join.Archived}})
	return map[string]any{"id": in.Keep, "moved": len(changed)}, err
}

func splitParty(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
	r, err := tx.Get(ctx, "parties", in.ID)
	if err != nil {
		return nil, err
	}
	var is struct {
		JoinedInto string
		Joined     struct {
			Moved    []moved
			Before   map[string]json.RawMessage
			Archived bool
		}
	}
	if err := r.Read(&is); err != nil {
		return nil, err
	}
	if is.JoinedInto == "" {
		return nil, shared.Refuse("this one is not joined with another")
	}
	for _, m := range is.Joined.Moved {
		now, err := tx.Get(ctx, m.Collection, m.ID)
		if err != nil {
			continue // Deleted since then.
		}
		var fields map[string]any
		if now.Read(&fields) == nil && fields[m.Field] == is.JoinedInto {
			if _, err := tx.Put(ctx, m.Collection, m.ID, map[string]any{m.Field: in.ID}); err != nil {
				return nil, err
			}
		}
	}
	if len(is.Joined.Before) > 0 {
		if _, err := tx.Put(ctx, "parties", is.JoinedInto, is.Joined.Before); err != nil {
			return nil, err
		}
	}
	var archived any
	if is.Joined.Archived {
		archived = true
	}
	_, err = tx.Put(ctx, "parties", in.ID, map[string]any{"archived": archived, "joinedInto": nil, "joined": nil})
	return map[string]any{"id": in.ID, "moved": len(is.Joined.Moved)}, err
}

var (
	notDigits = regexp.MustCompile(`\D+`)
	firmForms = regexp.MustCompile(`(?i)[\s,.]+(gmbh( & co\.? kg)?|ug|ag|ltd|limited|llc|inc|s\.?l\.?|s\.?a\.?|sarl|sas|b\.?v\.?|srl|kg|ohg|e\.?k\.?)\.?$`)
)

// twins finds probable doubles without asking a model.
func twins(ctx context.Context, tx *shared.Tx, _ struct{}) (any, error) {
	all, err := tx.All(ctx, "parties", map[string]any{"joinedInto": map[string]any{"set": false}})
	if err != nil {
		return nil, err
	}
	type pair struct {
		Keep   map[string]string `json:"keep"`
		Join   map[string]string `json:"join"`
		Reason string            `json:"because"`
	}
	found, seen, paired := []pair{}, map[string]Party{}, map[string]bool{}
	for _, r := range all {
		p := Party{ID: r.ID}
		if err := r.Read(&p); err != nil {
			return nil, err
		}
		keys := [][2]string{}
		for _, mail := range p.Email {
			keys = append(keys, [2]string{"mail", plain(mail)})
		}
		for _, phone := range p.Phone {
			if digits := notDigits.ReplaceAllString(phone, ""); len(digits) >= 8 {
				keys = append(keys, [2]string{"phone", digits[len(digits)-8:]})
			}
		}
		keys = append(keys, [2]string{"tax number", plain(p.TaxID)}, [2]string{"iban", strings.ReplaceAll(plain(p.IBAN), " ", "")}, [2]string{"name", plain(firmForms.ReplaceAllString(p.Name, ""))})
		for _, key := range keys {
			if key[1] == "" {
				continue
			}
			first, there := seen[key[0]+key[1]]
			if !there {
				seen[key[0]+key[1]] = p
				continue
			}
			if first.ID != p.ID && !paired[first.ID+" "+p.ID] {
				paired[first.ID+" "+p.ID] = true
				found = append(found, pair{map[string]string{"id": first.ID, "name": first.Name}, map[string]string{"id": p.ID, "name": p.Name}, "the same " + key[0]})
			}
		}
	}
	return map[string]any{"twins": found}, nil
}
