package company

import (
	"cmp"
	"context"
	"slices"

	"kami/internal/shared"
)

// Area is a part of the business that Kami can take care of.
type Area struct {
	ID    string // As in the collection areas.
	Title string
	App   string // The App that shows it, or "".
	// Does is one line for the card of the setup.
	Does string
	// Topic is the starter of its topic with the scheduled tasks, or "".
	Topic string
	// Collections have their records in this area. One with an outside home is copied into them.
	Collections []string
}

// Areas are in the order in which a business usually needs them.
var Areas = []Area{
	{"customers", "Customers", "customers", "People, firms, open deals and what was said", "customers", []string{"parties", "deals", "touches"}},
	{"invoices", "Invoices", "invoices", "Quotes, invoices, reminders and who still owes", "money", []string{"papers"}},
	{"money", "Money", "money", "Bank lines, receipts, the end of the month and the cash ahead", "money", []string{"accounts", "movements", "categories", "commitments", "periods", "rules", "entries", "chart"}},
	{"support", "Support", "support", "Questions and complaints, and until when they are due", "support", []string{"cases"}},
	{"marketing", "Marketing", "marketing", "Campaigns, posts and who agreed to get news", "marketing", []string{"campaigns"}},
	{"company", "Company", "company", "The map: what goes in and out, and how it runs", "", []string{"boxes"}},
	{"stock", "Products and stock", "", "Products, prices and what is there", "", []string{"items"}},
	{"people", "People", "", "The team, hours and absences", "", []string{"work"}},
	{"projects", "Projects and bookings", "", "Jobs, projects and bookings", "", []string{"work"}},
}

func AreaOf(id string) (Area, bool) {
	at := slices.IndexFunc(Areas, func(a Area) bool { return a.ID == id })
	if at < 0 {
		return Area{}, false
	}
	return Areas[at], true
}

// Home is where the records of an area are right.
type Home struct {
	Name           string `json:"name"`
	State          string `json:"state"`
	Home           string `json:"home"`
	Connection     string `json:"connection,omitempty"`
	ConnectionName string `json:"connectionName,omitempty"`
	Link           string `json:"link,omitempty"`
	How            string `json:"how,omitempty"`
	Topic          string `json:"topic,omitempty"`
}

func (s *Service) areaCommands() []shared.Command {
	return []shared.Command{
		command("area.set", "Sets an area up, or changes where it lives. home is kami or outside; outside needs the id and the name of the connected account.",
			`{"id":"customers","name":"Customers","home":"kami","connection":"","connectionName":"","link":"","how":"From your mail"}`, false, s.setArea),
		command("area.compare", "Before an area changes its home: puts what Kami has beside what a connected account has, with counts, sums and the names of what only one of them has.",
			`{"id":"customers","connection":"hubspot"}`, true, s.compare),
		command("area.feed", "Bank lines and balances of a connected account come into Money by themselves, such as those of Stripe or an accounting program. A connected bank does so without this. off stops it.",
			`{"connection":"stripe","name":"Stripe","off":false}`, false, s.feed),
		command("area.off", "Stops an area. Its records stay.", `{"id":"customers"}`, false, func(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
			if _, err := tx.Get(ctx, "areas", in.ID); err != nil {
				return nil, shared.Refuse("the area %q was not set up", in.ID)
			}
			_, err := tx.Put(ctx, "areas", in.ID, map[string]any{"state": "off"})
			return map[string]string{"id": in.ID}, err
		}),
	}
}

func (s *Service) setArea(ctx context.Context, tx *shared.Tx, in struct{ ID, Name, Home, Connection, ConnectionName, Link, How, Topic string }) (any, error) {
	area, known := AreaOf(in.ID)
	if !known {
		ids := []string{}
		for _, a := range Areas {
			ids = append(ids, a.ID)
		}
		return nil, shared.Refuse("there is no area %q. There are %v", in.ID, ids)
	}
	if in.Home == "" {
		in.Home = "kami"
	}
	if in.Home != "kami" && (in.Connection == "" || in.ConnectionName == "") {
		return nil, shared.Refuse("an outside home needs the id and the name of its connected account")
	}
	if in.Home == "kami" {
		in.Connection, in.ConnectionName, in.Link = "", "", ""
	}
	set := map[string]any{"name": cmp.Or(in.Name, area.Title), "state": "on", "home": in.Home, "connection": orNil(in.Connection), "connectionName": orNil(in.ConnectionName), "link": orNil(in.Link)}
	if in.How != "" {
		set["how"] = in.How
	}
	if in.Topic != "" {
		set["topic"] = in.Topic
	}
	if r, err := tx.Get(ctx, "areas", in.ID); err != nil {
		set["since"] = s.today()
	} else {
		var before Home
		if err := r.Read(&before); err != nil {
			return nil, err
		}
		if before.Home == "outside" && before.Connection != in.Connection {
			if err := s.leave(ctx, tx, area, before.Connection); err != nil {
				return nil, err
			}
		}
	}
	if (in.ID == "money" || in.ID == "invoices") && in.Home == "kami" {
		if err := seedCategories(ctx, tx); err != nil {
			return nil, err
		}
	}
	if err := seedBox(ctx, tx, in.ID); err != nil {
		return nil, err
	}
	_, err := tx.Put(ctx, "areas", in.ID, set)
	return map[string]string{"id": in.ID, "home": in.Home}, err
}

func orNil(text string) any {
	if text == "" {
		return nil
	}
	return text
}

// Homes gives the areas that are on, by id.
func Homes(ctx context.Context, d *shared.Database) (map[string]Home, error) {
	page, err := d.List(ctx, "areas", shared.ListOptions{Where: map[string]any{"state": "on"}})
	if err != nil {
		return nil, err
	}
	homes := map[string]Home{}
	for _, r := range page.Records {
		var home Home
		if err := r.Read(&home); err != nil {
			return nil, err
		}
		homes[r.ID] = home
	}
	return homes, nil
}
