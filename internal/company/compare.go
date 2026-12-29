package company

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"slices"

	"kami/internal/shared"
)

// listedNames is how many names stand beside a number that differs.
const listedNames = 30

// Holding is what one program has in a collection.
type Holding struct {
	Records int               `json:"records"`
	Sums    map[string]Amount `json:"sums,omitempty"` // By currency: the totals of papers, and what deals are worth.
}

// Compared puts a collection of Kami beside the same one of a connected account.
type Compared struct {
	Collection  string   `json:"collection"`
	Kami        Holding  `json:"kami"`
	Outside     Holding  `json:"outside"`
	Both        int      `json:"both"`
	OnlyKami    []string `json:"onlyKami"`
	OnlyOutside []string `json:"onlyOutside"`
}

func (s *Service) compare(ctx context.Context, tx *shared.Tx, in struct{ ID, Connection string }) (any, error) {
	area, known := AreaOf(in.ID)
	if !known {
		return nil, shared.Refuse("there is no area %q", in.ID)
	}
	if s.Read == nil || in.Connection == "" {
		return nil, shared.Refuse("name the connected account")
	}
	all, found := []Compared{}, 0
	for _, collection := range area.Collections {
		var there []Outside
		for after := int64(0); ; {
			batch, err := s.Read(ctx, in.Connection, collection, after, copyStep)
			if err != nil {
				return nil, err
			}
			there = append(there, slices.DeleteFunc(slices.Clone(batch), func(o Outside) bool { return o.Gone })...)
			if len(batch) < copyStep {
				break
			}
			after = batch[len(batch)-1].Changed
		}
		if len(there) == 0 {
			continue
		}
		found += len(there)
		records, err := tx.All(ctx, collection, map[string]any{"archived": map[string]any{"ne": true}})
		if err != nil {
			return nil, err
		}
		here := map[string]int{} // What makes a record the same, and which one that is.
		done := Compared{Collection: collection, Kami: Holding{Sums: map[string]Amount{}}, Outside: Holding{Sums: map[string]Amount{}}, OnlyKami: []string{}, OnlyOutside: []string{}}
		values, met := make([]map[string]json.RawMessage, len(records)), make([]bool, len(records))
		for i, r := range records {
			if err := r.Read(&values[i]); err != nil {
				return nil, err
			}
			done.Kami.add(collection, values[i])
			var from Origin
			_ = json.Unmarshal(values[i]["from"], &from)
			if from.Connection == in.Connection {
				here["\x00"+from.ID] = i + 1
			}
			for _, key := range keysOf(collection, values[i]) {
				here[key] = cmp.Or(here[key], i+1)
			}
		}
		for _, o := range there {
			done.Outside.add(collection, o.Value)
			at := here["\x00"+o.ID]
			for _, key := range keysOf(collection, o.Value) {
				at = cmp.Or(at, here[key])
			}
			if at > 0 && !met[at-1] {
				met[at-1] = true
				done.Both++
			} else if len(done.OnlyOutside) < listedNames {
				done.OnlyOutside = append(done.OnlyOutside, cmp.Or(o.Title, o.ID))
			}
		}
		for i, value := range values {
			if !met[i] && len(done.OnlyKami) < listedNames {
				done.OnlyKami = append(done.OnlyKami, nameOf(value))
			}
		}
		all = append(all, done)
	}
	if found == 0 {
		return nil, shared.Refuse("this account gives no records of %s. Import them from a file, or make its plugin give them with record", area.Title)
	}
	return map[string]any{"collections": all}, nil
}

func (s *Holding) add(collection string, value map[string]json.RawMessage) {
	s.Records++
	name := map[string]string{"papers": "gross", "deals": "worth"}[collection]
	var amount Amount
	if name == "" || json.Unmarshal(value[name], &amount) != nil || amount.Currency == "" {
		return
	}
	sum := s.Sums[amount.Currency]
	s.Sums[amount.Currency] = Amount{sum.Amount + amount.Amount, amount.Currency}
}

func nameOf(value map[string]json.RawMessage) string {
	for _, name := range []string{"number", "name", "title", "text"} {
		var text string
		if json.Unmarshal(value[name], &text) == nil && text != "" {
			return text
		}
	}
	return ""
}

// feed takes the bank lines of a connected account in, or stops that.
func (s *Service) feed(ctx context.Context, tx *shared.Tx, in struct {
	Connection, Name string
	Off              bool
}) (any, error) {
	if _, err := tx.Get(ctx, "areas", "money"); errors.Is(err, shared.ErrNotFound) {
		return nil, shared.Refuse("set up the area money first")
	} else if err != nil {
		return nil, err
	}
	if in.Connection == "" {
		return nil, shared.Refuse("name the connected account")
	}
	feeds, err := feedsOf(ctx, tx)
	if err != nil {
		return nil, err
	}
	feeds = slices.DeleteFunc(feeds, func(f Feed) bool { return f.Connection == in.Connection })
	if !in.Off {
		feeds = append(feeds, Feed{in.Connection, cmp.Or(in.Name, in.Connection)})
	}
	_, err = tx.Put(ctx, "areas", "money", map[string]any{"feeds": feeds})
	return map[string]any{"feeds": feeds}, err
}

// leave makes the records of an area Kami's own that a program was right about until now.
func (s *Service) leave(ctx context.Context, tx *shared.Tx, area Area, connection string) error {
	for _, collection := range area.Collections {
		records, err := tx.All(ctx, collection, map[string]any{"from.connection": connection})
		if err != nil {
			return err
		}
		for _, r := range records {
			var is struct{ From Origin }
			if err := r.Read(&is); err != nil {
				return err
			}
			if is.From.Left != "" {
				continue
			}
			is.From.Left = s.today()
			if _, err := tx.Put(ctx, collection, r.ID, map[string]any{"from": is.From}); err != nil {
				return err
			}
		}
	}
	return nil
}
