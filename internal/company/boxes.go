package company

import (
	"cmp"
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"

	"kami/internal/shared"
)

// The boxes of Kami's areas. Their texts are English in the database until somebody changes
// them, and the App Company shows them in the language of the owner.
//
//go:embed boxes.json
var boxesFile []byte

var usualBoxes = sync.OnceValues(func() (map[string]map[string]any, error) {
	var all []map[string]any
	err := json.Unmarshal(boxesFile, &all)
	found := map[string]map[string]any{}
	for _, box := range all {
		id, _ := box["id"].(string)
		delete(box, "id")
		found[id] = box
	}
	return found, err
})

// seedBox puts an area on the map, and the business around it. A box that somebody deleted
// comes back only when its area is set up again.
func seedBox(ctx context.Context, tx *shared.Tx, area string) error {
	usual, err := usualBoxes()
	if err != nil {
		return err
	}
	for _, id := range []string{"company", area} {
		box, there := usual[id]
		if !there {
			continue
		}
		if _, err := tx.Get(ctx, "boxes", id); err == nil {
			continue
		} else if !errors.Is(err, shared.ErrNotFound) {
			return err
		}
		set := map[string]any{}
		for name, value := range box {
			set[name] = value
		}
		if id != "company" {
			set["of"] = "company"
		} else if b, err := business(ctx, tx); err != nil {
			return err
		} else if b.Name != "" {
			set["name"] = b.Name
		}
		if _, err := tx.Put(ctx, "boxes", id, set); err != nil {
			return err
		}
	}
	return nil
}

// Measure says whether a box works: a number from a query, and which numbers are good.
type Measure struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Query   string `json:"query,omitempty"`
	Records string `json:"records,omitempty"`
	// Unit is money, days, hours, percent or a word. Without one it is a count.
	Unit   string   `json:"unit,omitempty"`
	Good   *float64 `json:"good,omitempty"`
	Bad    *float64 `json:"bad,omitempty"`
	Better string   `json:"better,omitempty"`
}

// share is how far a value is from good (0) to bad (1), and beyond. Nil says that nobody
// said what is good.
func (m Measure) share(value float64) *float64 {
	if m.Good == nil || m.Bad == nil || *m.Good == *m.Bad {
		return nil
	}
	share := (value - *m.Good) / (*m.Bad - *m.Good)
	return &share
}

type Flow struct {
	What    string `json:"what"`
	From    string `json:"from,omitempty"`
	To      string `json:"to,omitempty"`
	Outside string `json:"outside,omitempty"`
}

type Box struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Of       string    `json:"of,omitempty"`
	Area     string    `json:"area,omitempty"`
	What     string    `json:"what,omitempty"`
	Takes    []Flow    `json:"takes,omitempty"`
	Gives    []Flow    `json:"gives,omitempty"`
	Measures []Measure `json:"measures,omitempty"`
	Rank     float64   `json:"rank,omitempty"`
}

// Measured is a measure with its value now.
type Measured struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Unit     string   `json:"unit,omitempty"`
	Currency string   `json:"currency,omitempty"`
	Value    *float64 `json:"value"`
	Good     *float64 `json:"good,omitempty"`
	Bad      *float64 `json:"bad,omitempty"`
	// State is good, warn or bad, or empty when nobody said what is good.
	State string `json:"state,omitempty"`
	// Listed says that the records behind it can be shown.
	Listed bool   `json:"listed,omitempty"`
	Error  string `json:"error,omitempty"`
	share  float64
}

type stuck struct {
	Box     string  `json:"box"`
	Measure string  `json:"measure"`
	Name    string  `json:"name"`
	Value   float64 `json:"value"`
}

func (s *Service) mapCommands() []shared.Command {
	return []shared.Command{
		{Name: "map", Reads: true, About: "The numbers of the map: each box with its measures now, whether they are good, warn or bad, and stuck: where it gets stuck most, the first one along the flow when several are as bad.",
			Input: `{}`, Work: s.measured},
		{Name: "map.records", Reads: true, About: "The records behind a measure of the map.", Input: `{"box":"invoices","measure":"late"}`, Work: s.behind},
		{Name: "box.measure", About: "Adds a measure to a box of the map, changes one with the same id, or takes it away with remove. query is one SELECT over the views that gives one number; :today and :currency can stand in it. records is a SELECT that gives id, collection, name and note of what is behind it. unit is money (cents), days, hours, percent or empty for a count. good and bad are the numbers at which it is all right and at which it needs somebody.",
			Input: `{"box":"invoices","measure":{"id":"late","name":"Invoices that are late","query":"SELECT count(*) FROM papers WHERE …","records":"SELECT id,'papers' AS collection,number AS name,due AS note FROM papers WHERE …","unit":"","good":0,"bad":5},"remove":false}`, Work: s.setMeasure},
	}
}

// ask runs a query of a measure with what it may name.
func (s *Service) ask(ctx context.Context, d *shared.Database, query, currency string) ([][]any, error) {
	var args []any
	for name, value := range map[string]string{"today": s.today(), "currency": currency} {
		if strings.Contains(query, ":"+name) {
			args = append(args, sql.Named(name, value))
		}
	}
	found, err := d.Query(ctx, query, args...)
	return found.Rows, err
}

func (s *Service) value(ctx context.Context, d *shared.Database, m Measure, currency string) (*float64, error) {
	rows, err := s.ask(ctx, d, m.Query, currency)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 || len(rows[0]) != 1 {
		return nil, errors.New("a measure is one number: one row with one column")
	}
	var value float64
	switch n := rows[0][0].(type) {
	case nil:
		return nil, nil // Nothing to measure yet.
	case int64:
		value = float64(n)
	case float64:
		value = n
	default:
		return nil, errors.New("a measure is a number")
	}
	return &value, nil
}

func boxes(ctx context.Context, d *shared.Database) ([]Box, string, error) {
	page, err := d.List(ctx, "boxes", shared.ListOptions{Limit: 500})
	if err != nil {
		return nil, "", err
	}
	all := make([]Box, len(page.Records))
	for i, r := range page.Records {
		if err := r.Read(&all[i]); err != nil {
			return nil, "", err
		}
		all[i].ID = r.ID
	}
	slices.SortStableFunc(all, func(a, b Box) int { return cmp.Or(cmp.Compare(a.Rank, b.Rank), strings.Compare(a.Name, b.Name)) })
	var is struct{ Currency string }
	r, err := d.Get(ctx, "business", "main")
	if errors.Is(err, shared.ErrNotFound) {
		return all, "", nil
	} else if err == nil {
		err = r.Read(&is)
	}
	return all, is.Currency, err
}

func (s *Service) measured(ctx context.Context, d *shared.Database, _ shared.Author, _ json.RawMessage) (any, error) {
	all, currency, err := boxes(ctx, d)
	if err != nil {
		return nil, err
	}
	stopped, err := d.List(ctx, "areas", shared.ListOptions{Where: map[string]any{"state": "off"}})
	if err != nil {
		return nil, err
	}
	type numbers struct {
		ID       string     `json:"id"`
		State    string     `json:"state,omitempty"`
		Measures []Measured `json:"measures"`
	}
	answer, where := []numbers{}, map[string][]Measured{}
	for _, box := range all {
		if slices.ContainsFunc(stopped.Records, func(r shared.Record) bool { return r.ID == box.Area }) {
			continue
		}
		one := numbers{ID: box.ID, Measures: []Measured{}}
		for _, m := range box.Measures {
			is := Measured{ID: m.ID, Name: m.Name, Unit: m.Unit, Good: m.Good, Bad: m.Bad, Listed: m.Records != ""}
			if m.Unit == "money" {
				is.Currency = currency
			}
			if is.Value, err = s.value(ctx, d, m, currency); err != nil {
				is.Error = err.Error()
			} else if is.Value != nil {
				if share := m.share(*is.Value); share != nil {
					is.share = *share
					switch {
					case *share <= 0:
						is.State = "good"
					case *share < 1:
						is.State = "warn"
					default:
						is.State = "bad"
					}
				}
			}
			one.State = worse(one.State, is.State)
			one.Measures = append(one.Measures, is)
		}
		where[box.ID] = one.Measures
		answer = append(answer, one)
	}
	result := map[string]any{"boxes": answer, "today": s.today()}
	var worst *stuck
	most := 0.0
	for _, box := range along(all) {
		for _, m := range where[box.ID] {
			if m.Value != nil && min(m.share, 1) > most { // As bad is not worse: then the earlier one counts.
				most, worst = min(m.share, 1), &stuck{box.ID, m.ID, m.Name, *m.Value}
			}
		}
	}
	if worst != nil {
		result["stuck"] = worst
	}
	return result, nil
}

func worse(a, b string) string {
	order := []string{"", "good", "warn", "bad"}
	return order[max(slices.Index(order, a), slices.Index(order, b))]
}

// along puts the boxes in the order in which things flow through the business. In a circle
// their rank decides where it begins.
func along(all []Box) []Box {
	left, sorted := slices.Clone(all), make([]Box, 0, len(all))
	feeds := func(from, to Box) bool {
		return from.ID != to.ID && (slices.ContainsFunc(from.Gives, func(f Flow) bool { return f.To == to.ID }) || slices.ContainsFunc(to.Takes, func(f Flow) bool { return f.From == from.ID }))
	}
	for len(left) > 0 {
		next := slices.IndexFunc(left, func(box Box) bool {
			return !slices.ContainsFunc(left, func(other Box) bool { return feeds(other, box) })
		})
		next = max(next, 0)
		sorted = append(sorted, left[next])
		left = slices.Delete(left, next, next+1)
	}
	return sorted
}

func (s *Service) behind(ctx context.Context, d *shared.Database, _ shared.Author, raw json.RawMessage) (any, error) {
	var in struct{ Box, Measure string }
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	all, currency, err := boxes(ctx, d)
	if err != nil {
		return nil, err
	}
	for _, box := range all {
		for _, m := range box.Measures {
			if box.ID != in.Box || m.ID != in.Measure {
				continue
			}
			found, err := s.records(ctx, d, m, currency)
			if err != nil {
				return nil, shared.Refuse("%s", err)
			}
			return map[string]any{"name": m.Name, "records": found}, nil
		}
	}
	return nil, shared.Refuse("there is no measure %q in the box %q", in.Measure, in.Box)
}

type behind struct {
	ID         any `json:"id"`
	Collection any `json:"collection"`
	Name       any `json:"name"`
	Note       any `json:"note"`
}

func (s *Service) records(ctx context.Context, d *shared.Database, m Measure, currency string) ([]behind, error) {
	found := []behind{}
	if m.Records == "" {
		return found, nil
	}
	rows, err := s.ask(ctx, d, m.Records, currency)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		if len(row) != 4 {
			return nil, errors.New("records gives four columns: id, collection, name and note")
		}
		found = append(found, behind{row[0], row[1], row[2], row[3]})
	}
	return found, nil
}

func (s *Service) setMeasure(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in struct {
		Box     string  `json:"box"`
		Measure Measure `json:"measure"`
		Remove  bool    `json:"remove"`
	}
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	m := in.Measure
	if m.ID == "" {
		return nil, shared.Refuse("a measure needs an id, such as late")
	}
	all, currency, err := boxes(ctx, d)
	if err != nil {
		return nil, err
	}
	at := slices.IndexFunc(all, func(box Box) bool { return box.ID == in.Box })
	if at < 0 {
		return nil, shared.Refuse("there is no box %q. Write it into the collection boxes first", in.Box)
	}
	measures := all[at].Measures
	old := slices.IndexFunc(measures, func(one Measure) bool { return one.ID == m.ID })
	answer := map[string]any{"box": in.Box, "measure": m.ID}
	if in.Remove {
		if old >= 0 {
			measures = slices.Delete(measures, old, old+1)
		}
	} else {
		if old >= 0 { // What is left out stays, so that an App can change a limit alone.
			was := measures[old]
			m.Name, m.Query, m.Records, m.Unit = cmp.Or(m.Name, was.Name), cmp.Or(m.Query, was.Query), cmp.Or(m.Records, was.Records), cmp.Or(m.Unit, was.Unit)
			m.Good, m.Bad = cmp.Or(m.Good, was.Good), cmp.Or(m.Bad, was.Bad)
		}
		if m.Name == "" || m.Query == "" {
			return nil, shared.Refuse("a measure needs a name and a query")
		}
		m.Better = ""
		if m.Good != nil && m.Bad != nil {
			m.Better = "low"
			if *m.Good > *m.Bad {
				m.Better = "high"
			}
		}
		// It is tried before it is kept.
		if answer["value"], err = s.value(ctx, d, m, currency); err != nil {
			return nil, shared.Refuse("the query does not work: %s", err)
		}
		if _, err := s.records(ctx, d, m, currency); err != nil {
			return nil, shared.Refuse("the query of records does not work: %s", err)
		}
		if old >= 0 {
			measures[old] = m
		} else {
			measures = append(measures, m)
		}
	}
	return answer, d.Update(ctx, author, func(tx *shared.Tx) error {
		_, err := tx.Put(ctx, "boxes", in.Box, map[string]any{"measures": measures})
		return err
	})
}
