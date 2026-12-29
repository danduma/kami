package accounts

import (
	"encoding/json"
	"testing"
	"time"
)

// recorded lists the records of a source by the id of their item.
func recorded(t *testing.T, c *Client, source string) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, item := range collect(t, c, source) {
		if item.Record == nil {
			t.Fatalf("%s is no record", item.ID)
		}
		value, _ := json.Marshal(item.Record.Value)
		out[item.ID] = item.Record.Collection + " " + string(value)
	}
	return out
}

func same(t *testing.T, got, want map[string]string) {
	t.Helper()
	for id, value := range want {
		if got[id] != value {
			t.Errorf("%s:\n got %s\nwant %s", id, got[id], value)
		}
	}
	if len(got) != len(want) {
		t.Errorf("%d records instead of %d: %v", len(got), len(want), got)
	}
}

func TestDecimalAmounts(t *testing.T) {
	for _, test := range []struct {
		amount, code string
		want         int64
		fine         bool
	}{{"1200.5", "eur", 120050, true}, {"-0.10", "USD", -10, true}, {"500", "JPY", 500, true}, {"1.234", "KWD", 1234, true}, {"1.005", "EUR", 0, false}, {"", "EUR", 0, false}, {"5", "", 0, false}, {"1e40", "EUR", 0, false}, {"0.29", "EUR", 29, true}} {
		if got := decimal(test.amount, test.code); (got != nil) != test.fine || got != nil && got.Amount != test.want {
			t.Errorf("%s %s: %v", test.amount, test.code, got)
		}
	}
	if stripeMoney(500, "isk").Amount != 5 || stripeMoney(500, "jpy").Amount != 500 {
		t.Error("Stripe sends krónur with two digits and yen without")
	}
}

func TestStripeRecords(t *testing.T) {
	pages := map[string]string{
		"GET api.stripe.com/v1/customers?": `{"data":[{"id":"cus_1","name":"Bakery Korn","email":"office@korn.test","phone":null,"currency":"eur","preferred_locales":["de-DE"],
			"address":{"line1":"Hafenstraße 1","line2":null,"postal_code":"20095","city":"Hamburg","state":null,"country":"DE"},"tax_ids":{"data":[{"type":"eu_vat","value":"DE123456788"}]}}]}`,
		"GET api.stripe.com/v1/products?": `{"data":[{"id":"prod_1","name":"Menu cards","description":null,"active":false,"unit_label":"pack","default_price":{"currency":"eur","unit_amount":4900}}]}`,
		"GET api.stripe.com/v1/invoices?": `{"data":[
			{"id":"in_1","number":"K-0001","status":"open","currency":"eur","customer":"cus_1","customer_name":"Bakery Korn","created":1796083200,"due_date":1797292800,"total":11900,"total_excluding_tax":10000,"amount_paid":0,"amount_remaining":11900,
			 "status_transitions":{"finalized_at":1796169600,"paid_at":null},"lines":{"has_more":true,"data":[]}},
			{"id":"in_2","number":"K-0002","status":"uncollectible","currency":"eur","customer":"cus_1","created":1796083200,"total":500,"total_excluding_tax":500,"amount_paid":0,"amount_remaining":500,"lines":{"data":[]}}]}`,
		"GET api.stripe.com/v1/invoices/in_1/lines?": `{"data":[{"id":"il_1","description":"Menu cards","amount":10000,"quantity":2,"pricing":{"price_details":{"product":"prod_1"},"unit_amount_decimal":"5000"},"taxes":[{"tax_behavior":"exclusive"}]}]}`,
		"GET api.stripe.com/v1/credit_notes?":        `{"data":[{"id":"cn_1","number":"K-0001-CN-01","status":"issued","currency":"eur","customer":"cus_1","invoice":"in_1","created":1796256000,"total":1190,"total_excluding_tax":1000}]}`,
	}
	same(t, recorded(t, connect(t, "stripe", nil, pages), "customers"), map[string]string{
		"cus_1":  `parties {"address":{"city":"Hamburg","country":"DE","postcode":"20095","street":"Hafenstraße 1"},"currency":"EUR","email":["office@korn.test"],"language":"de","name":"Bakery Korn","roles":["customer"],"taxId":"DE123456788"}`,
		"prod_1": `items {"archived":true,"name":"Menu cards","price":{"amount":4900,"currency":"EUR"},"unit":"pack"}`,
	})
	same(t, recorded(t, connect(t, "stripe", nil, pages), "invoices"), map[string]string{
		"in_1": `papers {"currency":"EUR","due":"2026-12-15","gross":{"amount":11900,"currency":"EUR"},"issued":"2026-12-02","kind":"invoice","lines":[{"item":"prod_1","net":{"amount":10000,"currency":"EUR"},"price":{"amount":5000,"currency":"EUR"},"quantity":2,"text":"Menu cards"}],"net":{"amount":10000,"currency":"EUR"},"number":"K-0001","open":{"amount":11900,"currency":"EUR"},"paid":{"amount":0,"currency":"EUR"},"party":"cus_1","partyName":"Bakery Korn","tax":{"amount":1900,"currency":"EUR"}}`,
		"in_2": `papers {"currency":"EUR","gross":{"amount":500,"currency":"EUR"},"issued":"2026-12-01","kind":"invoice","net":{"amount":500,"currency":"EUR"},"number":"K-0002","paid":{"amount":0,"currency":"EUR"},"party":"cus_1","state":"cancelled","stripeStatus":"uncollectible","tax":{"amount":0,"currency":"EUR"}}`,
		"cn_1": `papers {"currency":"EUR","gross":{"amount":1190,"currency":"EUR"},"issued":"2026-12-03","kind":"credit","net":{"amount":1000,"currency":"EUR"},"number":"K-0001-CN-01","of":"in_1","open":{"amount":0,"currency":"EUR"},"party":"cus_1","tax":{"amount":190,"currency":"EUR"}}`,
	})
	// Later only what something happened to is asked for, whatever it was.
	c := connect(t, "stripe", nil, map[string]string{
		"GET api.stripe.com/v1/events?|created[gte]=": `{"data":[{"id":"e3","type":"invoice.paid","data":{"object":{"id":"in_1","object":"invoice"}}},{"id":"e2","type":"invoice.updated","data":{"object":{"id":"in_1","object":"invoice"}}},{"id":"e1","type":"customer.updated","data":{"object":{"id":"cus_1","object":"customer"}}},{"id":"e0","type":"invoice.deleted","data":{"object":{"id":"in_9","object":"invoice"}}}]}`,
		"GET api.stripe.com/v1/invoices/in_1?":        `{"id":"in_1","number":"K-0001","status":"paid","currency":"eur","created":1796083200,"total":11900,"amount_paid":10000,"amount_remaining":0,"status_transitions":{"paid_at":1796256000}}`,
	})
	c.Since = time.Now().Add(-time.Hour)
	same(t, recorded(t, c, "invoices"), map[string]string{
		"in_1": `papers {"currency":"EUR","gross":{"amount":11900,"currency":"EUR"},"issued":"2026-12-01","kind":"invoice","number":"K-0001","open":{"amount":0,"currency":"EUR"},"paid":{"amount":10000,"currency":"EUR"},"paidOn":"2026-12-03"}`,
	})
}

func TestStripeBalance(t *testing.T) {
	got := recorded(t, connect(t, "stripe", nil, map[string]string{
		"GET api.stripe.com/v1/balance?":              `{"available":[{"amount":500,"currency":"eur"}],"pending":[{"amount":9465,"currency":"eur"}]}`,
		"GET api.stripe.com/v1/balance_transactions?": `{"data":[{"id":"txn_1","amount":10000,"fee":535,"currency":"eur","type":"charge","description":"Invoice K-0001","source":"ch_1","created":1796256000}]}`,
	}), "balance")
	today := time.Now().UTC().Format(time.DateOnly)
	same(t, got, map[string]string{
		"balance/eur": `accounts {"balance":{"amount":9965,"currency":"EUR"},"balanceOn":"` + today + `","currency":"EUR","kind":"service","name":"Stripe EUR"}`,
		"txn_1":       `movements {"account":"balance/eur","amount":{"amount":10000,"currency":"EUR"},"day":"2026-12-03","name":"Stripe","reference":"ch_1","text":"Invoice K-0001"}`,
		"txn_1/fee":   `movements {"account":"balance/eur","amount":{"amount":-535,"currency":"EUR"},"day":"2026-12-03","name":"Stripe","reference":"ch_1","text":"Stripe fee: Invoice K-0001"}`,
	})
}

func TestHubSpotRecords(t *testing.T) {
	pages := map[string]string{
		"GET api.hubapi.com/account-info/":                   `{"portalId":77,"uiDomain":"app-eu1.hubspot.com","companyCurrency":"EUR"}`,
		"GET api.hubapi.com/crm/v3/properties/contacts?":     `{"results":[{"name":"email","label":"Email","hubspotDefined":true},{"name":"paper","label":"Favourite paper","hubspotDefined":false}]}`,
		"GET api.hubapi.com/crm/v3/properties/":              `{"results":[]}`,
		"GET api.hubapi.com/crm/v3/pipelines/deals?":         `{"results":[{"id":"default","label":"Sales","stages":[{"id":"a","label":"Asked","displayOrder":0,"metadata":{"probability":"0.2","isClosed":"false"}},{"id":"b","label":"Contract sent","displayOrder":1,"metadata":{"probability":"0.9","isClosed":"false"}},{"id":"w","label":"Won","displayOrder":2,"metadata":{"probability":"1.0","isClosed":"true"}}]}]}`,
		"GET api.hubapi.com/crm/v3/objects/companies?":       `{"results":[{"id":"5","properties":{"name":"Bakery Korn","domain":"korn.test","city":"Hamburg","country":"Germany","hs_country_code":"DE","lifecyclestage":"customer"}}]}`,
		"GET api.hubapi.com/crm/v3/objects/contacts?|paper":  `{"results":[{"id":"1","properties":{"firstname":"Mara","lastname":"Korn","email":"mara@korn.test","associatedcompanyid":"5","lifecyclestage":"lead","paper":"Matt"}},{"id":"2","properties":{"email":"nora@berg.test","company":"Berg"}}]}`,
		"GET api.hubapi.com/crm/v3/objects/deals?":           `{"results":[{"id":"9","properties":{"dealname":"Menus","amount":"1200.50","pipeline":"default","dealstage":"b","closedate":"2027-01-15T12:00:00Z","hs_deal_stage_probability":"0.9"}},{"id":"10","properties":{"dealname":"Cards","pipeline":"default","dealstage":"w","closedate":"2026-12-01T12:00:00Z"}}]}`,
		"POST api.hubapi.com/crm/v4/associations/deals/comp": `{"results":[{"from":{"id":"9"},"to":[{"toObjectId":6,"associationTypes":[{"label":null}]},{"toObjectId":5,"associationTypes":[{"label":"Primary"}]}]}]}`,
		"POST api.hubapi.com/crm/v4/associations/deals/cont": `{"results":[{"from":{"id":"9"},"to":[{"toObjectId":1}]},{"from":{"id":"10"},"to":[{"toObjectId":2}]}]}`,
	}
	want := map[string]string{
		"companies/5": `parties {"address":{"city":"Hamburg","country":"DE"},"kind":"firm","name":"Bakery Korn","roles":["customer"],"website":"korn.test"}`,
		"contacts/1":  `parties {"Favourite paper":"Matt","email":["mara@korn.test"],"firm":"companies/5","kind":"person","name":"Mara Korn","roles":["lead"]}`,
		"contacts/2":  `parties {"company":"Berg","email":["nora@berg.test"],"kind":"person","name":"nora@berg.test"}`,
		"deals/9":     `deals {"chance":90,"closes":"2027-01-15","hubspotStage":"Contract sent","party":"companies/5","stage":"offer","title":"Menus","worth":{"amount":120050,"currency":"EUR"}}`,
		"deals/10":    `deals {"closedOn":"2026-12-01","hubspotStage":"Won","party":"contacts/2","stage":"won","title":"Cards"}`,
	}
	same(t, recorded(t, connect(t, "hubspot", nil, pages), "records"), want)
	pages["POST api.hubapi.com/crm/v3/objects/companies/search?"] = `{"results":[]}`
	pages["POST api.hubapi.com/crm/v3/objects/contacts/search?"] = `{"results":[{"id":"2","updatedAt":"2026-12-30T09:00:00Z","properties":{"email":"nora@berg.test"}}],"paging":{"next":{"after":"10000"}}}`
	pages["POST api.hubapi.com/crm/v3/objects/deals/search?"] = `{"results":[]}`
	c := connect(t, "hubspot", nil, pages)
	c.Since = time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC)
	same(t, recorded(t, c, "records"), map[string]string{"contacts/2": `parties {"email":["nora@berg.test"],"kind":"person","name":"nora@berg.test"}`})
}
