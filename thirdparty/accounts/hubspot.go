package accounts

import (
	"cmp"
	"context"
	"encoding/json"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const hubspotAPI = "https://api.hubapi.com/crm/"

type hubspotObject struct {
	ID         string
	Properties map[string]string
	Updated    time.Time `json:"updatedAt"`
}

type hubspotKind struct{ name, title, changed, fields string }

var hubspotKinds = []hubspotKind{
	{"companies", "name", "hs_lastmodifieddate", "name,domain,industry,phone,address,address2,zip,city,state,country,hs_country_code,description,lifecyclestage"},
	{"contacts", "firstname lastname", "lastmodifieddate", "firstname,lastname,email,phone,mobilephone,company,jobtitle,lifecyclestage,address,zip,city,state,country,hs_country_region_code,hs_language,associatedcompanyid"},
	{"deals", "dealname", "hs_lastmodifieddate", "dealname,amount,deal_currency_code,dealstage,closedate,pipeline,description,hs_deal_stage_probability,closed_lost_reason,hs_next_step"},
}

// hubspotStage is what a stage of a pipeline means in the data of the business.
type hubspotStage struct{ stage, name string }

func listHubSpot(ctx context.Context, c *Client, emit func(Item) error) error {
	var account struct {
		Portal   json.Number `json:"portalId"`
		Domain   string      `json:"uiDomain"`
		Currency string      `json:"companyCurrency"`
	}
	if err := c.get(ctx, "https://api.hubapi.com/account-info/v3/details", nil, &account); err != nil && !refused(err) {
		return err
	}
	for _, kind := range hubspotKinds {
		own, err := hubspotOwnFields(ctx, c, kind.name)
		if err != nil {
			return err
		}
		stages, with := map[string]hubspotStage{}, map[string]map[string]string{}
		if kind.name == "deals" {
			if stages, err = hubspotStages(ctx, c); err != nil {
				return err
			}
		}
		if err := eachHubSpot(ctx, c, kind, own, func(page []hubspotObject) error {
			if kind.name == "deals" && len(page) > 0 {
				for _, to := range []string{"companies", "contacts"} {
					if with[to], err = hubspotLinks(ctx, c, page, to); err != nil {
						return err
					}
				}
			}
			for _, o := range page {
				p, title, text := o.Properties, "", "HubSpot "+kind.name+"\n"
				for _, f := range strings.Fields(kind.title) {
					title = strings.TrimSpace(title + " " + p[f])
				}
				for _, f := range strings.Split(kind.fields, ",") {
					if p[f] != "" {
						text += "\n" + f + ": " + p[f]
					}
				}
				item := Item{ID: kind.name + "/" + o.ID, Version: o.Updated.String(), Title: cmp.Or(title, p["email"], p["domain"], "HubSpot "+o.ID), At: o.Updated, Text: text}
				if account.Portal != "" && account.Domain != "" {
					item.URL = "https://" + account.Domain + "/contacts/" + account.Portal.String() + "/record/" + map[string]string{"contacts": "0-1", "companies": "0-2", "deals": "0-3"}[kind.name] + "/" + o.ID
				}
				var fields map[string]any
				collection := "parties"
				switch kind.name {
				case "contacts":
					fields = map[string]any{"name": item.Title, "kind": "person", "email": filled(p["email"]), "phone": filled(p["phone"], p["mobilephone"]), "jobTitle": p["jobtitle"],
						"language": strings.ToLower(strings.SplitN(p["hs_language"], "-", 2)[0]), "address": hubspotAddress(p, p["hs_country_region_code"])}
					if p["associatedcompanyid"] != "" {
						fields["firm"] = "companies/" + p["associatedcompanyid"]
					} else {
						fields["company"] = p["company"]
					}
				case "companies":
					fields = map[string]any{"name": item.Title, "kind": "firm", "website": p["domain"], "phone": filled(p["phone"]), "note": p["description"], "industry": p["industry"],
						"address": hubspotAddress(p, p["hs_country_code"])}
				case "deals":
					collection = "deals"
					fields = hubspotDeal(p, stages, cmp.Or(p["deal_currency_code"], account.Currency))
					fields["title"] = item.Title
					for _, to := range []string{"contacts", "companies"} { // The company, if there is one.
						if id := with[to][o.ID]; id != "" {
							fields["party"] = to + "/" + id
						}
					}
				}
				if collection == "parties" {
					switch p["lifecyclestage"] {
					case "customer", "evangelist":
						fields["roles"] = []string{"customer"}
					case "lead", "marketingqualifiedlead", "salesqualifiedlead", "opportunity", "subscriber":
						fields["roles"] = []string{"lead"}
					}
				}
				for name, label := range own {
					if _, taken := fields[label]; !taken {
						fields[label] = p[name]
					}
				}
				item.Record = record(collection, fields)
				if err := emit(item); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			return err
		}
	}
	return nil
}

func hubspotAddress(p map[string]string, code string) map[string]string {
	return group(map[string]string{"street": p["address"], "more": p["address2"], "postcode": p["zip"], "city": p["city"], "region": p["state"], "country": cmp.Or(strings.ToUpper(code), p["country"])})
}

func hubspotDeal(p map[string]string, stages map[string]hubspotStage, code string) map[string]any {
	stage := stages[p["pipeline"]+"/"+p["dealstage"]]
	fields := map[string]any{"stage": cmp.Or(stage.stage, "new"), "hubspotStage": cmp.Or(stage.name, p["dealstage"]), "worth": decimal(p["amount"], code), "nextStep": p["hs_next_step"], "note": p["description"]}
	if chance, err := strconv.ParseFloat(p["hs_deal_stage_probability"], 64); err == nil {
		fields["chance"] = math.Round(chance * 100)
	}
	day := ""
	if at, err := time.Parse(time.RFC3339, p["closedate"]); err == nil {
		day = at.UTC().Format(time.DateOnly)
	}
	if stage.stage == "won" || stage.stage == "lost" {
		fields["closedOn"] = day
	} else {
		fields["closes"] = day
	}
	if stage.stage == "lost" {
		fields["lostWhy"] = p["closed_lost_reason"]
	}
	return fields
}

// eachHubSpot passes on the pages of a kind of record. What changed since a moment comes from the
// search, which ends after 10,000 records, so it begins again at the last one it had.
func eachHubSpot(ctx context.Context, c *Client, kind hubspotKind, own map[string]string, each func([]hubspotObject) error) error {
	names := strings.Split(kind.fields, ",")
	for name := range own {
		names = append(names, name)
	}
	slices.Sort(names)
	type list struct {
		Results []hubspotObject
		Paging  struct{ Next struct{ After string } }
	}
	if c.Since.IsZero() {
		query := url.Values{"limit": {"100"}, "properties": {strings.Join(names, ",")}}
		for {
			var page list
			if err := c.get(ctx, hubspotAPI+"v3/objects/"+kind.name, query, &page); err != nil {
				return err
			}
			if err := each(page.Results); err != nil || page.Paging.Next.After == "" {
				return err
			}
			query.Set("after", page.Paging.Next.After)
		}
	}
	since, after := c.Since, ""
	for {
		var page list
		search := map[string]any{"limit": 100, "properties": names,
			"filterGroups": []any{map[string]any{"filters": []any{map[string]any{"propertyName": kind.changed, "operator": "GTE", "value": strconv.FormatInt(since.UnixMilli(), 10)}}}},
			"sorts":        []any{map[string]any{"propertyName": kind.changed, "direction": "ASCENDING"}}}
		if after != "" {
			search["after"] = after
		}
		if err := c.post(ctx, hubspotAPI+"v3/objects/"+kind.name+"/search", search, &page); err != nil {
			return err
		}
		if err := each(page.Results); err != nil || page.Paging.Next.After == "" {
			return err
		}
		after = page.Paging.Next.After
		if n, _ := strconv.Atoi(after); n >= 10_000 {
			last := page.Results[len(page.Results)-1].Updated
			if !last.After(since) {
				return nil // So many at one moment. The next whole listing has the rest.
			}
			since, after = last, ""
		}
	}
}

// hubspotOwnFields are the fields that the owner added in HubSpot, by their label. A listing
// has room for a hundred of them in its address.
func hubspotOwnFields(ctx context.Context, c *Client, kind string) (map[string]string, error) {
	var all struct {
		Results []struct {
			Name, Label            string
			HubspotDefined, Hidden bool
		}
	}
	if err := c.get(ctx, hubspotAPI+"v3/properties/"+kind, nil, &all); err != nil {
		if refused(err) {
			return nil, nil
		}
		return nil, err
	}
	own := map[string]string{}
	for _, p := range all.Results {
		if !p.HubspotDefined && !p.Hidden && len(own) < 100 {
			own[p.Name] = cmp.Or(p.Label, p.Name)
		}
	}
	return own, nil
}

func hubspotStages(ctx context.Context, c *Client) (map[string]hubspotStage, error) {
	var all struct {
		Results []struct {
			ID, Label string
			Stages    []struct {
				ID, Label string
				Order     int `json:"displayOrder"`
				Metadata  struct{ Probability, IsClosed string }
			}
		}
	}
	if err := c.get(ctx, hubspotAPI+"v3/pipelines/deals", nil, &all); err != nil {
		if refused(err) {
			return nil, nil
		}
		return nil, err
	}
	stages := map[string]hubspotStage{}
	for _, line := range all.Results {
		first := math.MaxInt
		for _, s := range line.Stages {
			first = min(first, s.Order)
		}
		for _, s := range line.Stages {
			chance, _ := strconv.ParseFloat(s.Metadata.Probability, 64)
			stage := "talking"
			switch {
			case chance >= 1:
				stage = "won"
			case s.Metadata.IsClosed == "true":
				stage = "lost"
			case s.Order == first:
				stage = "new"
			case chance >= 0.6:
				stage = "offer"
			}
			stages[line.ID+"/"+s.ID] = hubspotStage{stage, s.Label}
		}
	}
	return stages, nil
}

// hubspotLinks says which company or contact each deal belongs to: the primary one if there is one.
func hubspotLinks(ctx context.Context, c *Client, page []hubspotObject, to string) (map[string]string, error) {
	inputs := []any{}
	for _, o := range page {
		inputs = append(inputs, map[string]any{"id": o.ID})
	}
	var out struct {
		Results []struct {
			From struct{ ID string }
			To   []struct {
				ID    json.Number              `json:"toObjectId"`
				Types []struct{ Label string } `json:"associationTypes"`
			}
		}
	}
	if err := c.post(ctx, hubspotAPI+"v4/associations/deals/"+to+"/batch/read", map[string]any{"inputs": inputs}, &out); err != nil {
		if refused(err) {
			return nil, nil
		}
		return nil, err
	}
	found := map[string]string{}
	for _, one := range out.Results {
		for _, target := range one.To {
			primary := slices.ContainsFunc(target.Types, func(t struct{ Label string }) bool { return t.Label == "Primary" })
			if found[one.From.ID] == "" || primary {
				found[one.From.ID] = target.ID.String()
			}
		}
	}
	return found, nil
}
