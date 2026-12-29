package accounts

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"time"

	"kami/internal/currency"
)

// money is an amount of docs/company-data.md: whole cents of a currency, or whole yen.
type money struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

// decimal reads an amount that a service writes with a point, such as "1200.5". It is nil if
// the amount or the currency is missing, or if there are parts of a cent.
func decimal(amount, code string) *money {
	n, ok := new(big.Rat).SetString(strings.TrimSpace(amount))
	if !ok || len(code) != 3 || len(amount) > 30 {
		return nil
	}
	unit := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(currency.Digits(code))), nil)
	if n.Mul(n, new(big.Rat).SetInt(unit)); !n.IsInt() || !n.Num().IsInt64() {
		return nil
	}
	return &money{n.Num().Int64(), strings.ToUpper(code)}
}

// record leaves out every field that is empty.
func record(collection string, fields map[string]any) *Record {
	r := &Record{Collection: collection, Value: map[string]json.RawMessage{}}
	for name, value := range fields {
		if empty(value) {
			continue
		}
		if data, err := json.Marshal(value); err == nil {
			r.Value[name] = data
		}
	}
	return r
}

func empty(value any) bool {
	v := reflect.ValueOf(value)
	switch v.Kind() {
	case reflect.Invalid:
		return true
	case reflect.String, reflect.Slice, reflect.Map:
		return v.Len() == 0
	case reflect.Pointer:
		return v.IsNil()
	}
	return false
}

// filled is a list or a group without its empty parts.
func filled(values ...string) []string {
	var out []string
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" && !slices.Contains(out, v) {
			out = append(out, v)
		}
	}
	return out
}

func group(fields map[string]string) map[string]string {
	for name, value := range fields {
		if strings.TrimSpace(value) == "" {
			delete(fields, name)
		}
	}
	return fields
}

func refused(err error) bool {
	var e *Error
	return errors.As(err, &e) && (e.Status == 401 || e.Status == 403)
}

const stripeAPI = "https://api.stripe.com/v1/"

type stripeAddress struct {
	Line1, Line2, City, State, Country string
	PostalCode                         string `json:"postal_code"`
}

// stripeMoney turns Stripe's smallest unit into that of the currency. Two currencies without
// cents are still sent with them, and one with cents is sent without.
func stripeMoney(amount int64, code string) *money {
	switch code = strings.ToUpper(code); code {
	case "":
		return nil
	case "ISK", "UGX":
		amount /= 100
	case "MGA":
		amount *= 100
	}
	return &money{amount, code}
}

func stripeDay(seconds int64) string {
	if seconds == 0 {
		return ""
	}
	return time.Unix(seconds, 0).UTC().Format(time.DateOnly)
}

// eachStripe passes on every object of a list, the newest first.
func eachStripe[T any](ctx context.Context, c *Client, path string, query url.Values, id func(T) string, each func(T) error) error {
	query.Set("limit", "100")
	for {
		var page struct {
			Data []T
			More bool `json:"has_more"`
		}
		if err := c.get(ctx, stripeAPI+path, query, &page); err != nil {
			return err
		}
		for _, one := range page.Data {
			if err := each(one); err != nil {
				return err
			}
		}
		if !page.More || len(page.Data) == 0 {
			return nil
		}
		query.Set("starting_after", id(page.Data[len(page.Data)-1]))
	}
}

// stripeList passes on every object, or with Since those that something happened to. Stripe has
// no list of changed objects, only one of events, which go back 30 days. A key that may not read
// events gets the whole list.
func stripeList[T any](ctx context.Context, c *Client, path, kind string, expand []string, id func(T) string, each func(T) error) error {
	query := url.Values{}
	if !c.Since.IsZero() && time.Since(c.Since) < 29*24*time.Hour {
		changed, err := stripeChanged(ctx, c, kind)
		if err == nil {
			for _, one := range changed {
				var got T
				for _, field := range expand {
					query.Add("expand[]", field)
				}
				err := c.get(ctx, stripeAPI+path+"/"+url.PathEscape(one), query, &got)
				var missing *Error
				if errors.As(err, &missing) && missing.Status == 404 || err == nil && id(got) == "" {
					continue
				}
				if err == nil {
					err = each(got)
				}
				if err != nil {
					return err
				}
				query = url.Values{}
			}
			return nil
		}
		if !refused(err) {
			return err
		}
	}
	for _, field := range expand {
		query.Add("expand[]", "data."+field)
	}
	return eachStripe(ctx, c, path, query, id, each)
}

func stripeChanged(ctx context.Context, c *Client, kind string) ([]string, error) {
	type event struct {
		ID   string
		Type string
		Data struct {
			Object struct{ ID, Object, Product string }
		}
	}
	var ids []string
	query := url.Values{"created[gte]": {fmt.Sprint(c.Since.Unix())}}
	err := eachStripe(ctx, c, "events", query, func(e event) string { return e.ID }, func(e event) error {
		id := e.Data.Object.ID
		if kind == "product" && e.Data.Object.Object == "price" {
			id = e.Data.Object.Product
		} else if e.Data.Object.Object != kind {
			return nil
		}
		if id != "" && !strings.HasSuffix(e.Type, ".deleted") && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
		return nil
	})
	return ids, err
}

type stripeCustomer struct {
	ID, Name, Email, Phone, Description, Currency string
	Created                                       int64
	Address                                       stripeAddress
	Locales                                       []string `json:"preferred_locales"`
	TaxIDs                                        struct {
		Data []struct{ Value string }
	} `json:"tax_ids"`
}

type stripeProduct struct {
	ID, Name, Description string
	Active                bool
	Created, Updated      int64
	Unit                  string `json:"unit_label"`
	Price                 *struct {
		Currency string
		Amount   *int64 `json:"unit_amount"`
	} `json:"default_price"`
}

func listStripeCustomers(ctx context.Context, c *Client, emit func(Item) error) error {
	err := stripeList(ctx, c, "customers", "customer", []string{"tax_ids"}, func(o stripeCustomer) string { return o.ID }, func(o stripeCustomer) error {
		fields := map[string]any{"name": cmp.Or(o.Name, o.Email, o.Description), "email": filled(o.Email), "phone": filled(o.Phone), "roles": []string{"customer"},
			"currency": strings.ToUpper(o.Currency), "note": o.Description, "address": group(map[string]string{
				"street": o.Address.Line1, "more": o.Address.Line2, "postcode": o.Address.PostalCode, "city": o.Address.City, "region": o.Address.State, "country": o.Address.Country})}
		if len(o.Locales) > 0 {
			fields["language"], _, _ = strings.Cut(o.Locales[0], "-")
		}
		if len(o.TaxIDs.Data) > 0 {
			fields["taxId"] = o.TaxIDs.Data[0].Value
		}
		return emit(Item{ID: o.ID, Version: "1", Title: cmp.Or(o.Name, o.Email, o.ID), URL: "https://dashboard.stripe.com/customers/" + o.ID, At: time.Unix(o.Created, 0),
			Text: strings.Join(filled("Stripe customer", o.Name, o.Email, o.Phone, o.Description, o.Address.City), "\n"), Record: record("parties", fields)})
	})
	if err != nil {
		return err
	}
	err = stripeList(ctx, c, "products", "product", []string{"default_price"}, func(o stripeProduct) string { return o.ID }, func(o stripeProduct) error {
		fields := map[string]any{"name": o.Name, "about": o.Description, "unit": o.Unit, "archived": !o.Active}
		if o.Price != nil && o.Price.Amount != nil {
			fields["price"] = stripeMoney(*o.Price.Amount, o.Price.Currency)
		}
		return emit(Item{ID: o.ID, Version: "1", Title: o.Name, URL: "https://dashboard.stripe.com/products/" + o.ID, At: time.Unix(o.Created, 0),
			Text: strings.Join(filled("Stripe product", o.Name, o.Description), "\n"), Record: record("items", fields)})
	})
	if refused(err) { // The products are an extra: the customers are here.
		return nil
	}
	return err
}

type stripeLine struct {
	ID, Description string
	Amount          int64
	Quantity        *float64
	Pricing         struct {
		Unit  string                   `json:"unit_amount_decimal"`
		Price struct{ Product string } `json:"price_details"`
	}
	Taxes []struct {
		Behavior string `json:"tax_behavior"`
	}
}

type stripeInvoice struct {
	ID, Number, Status, Currency, Customer, Description, Footer string
	Created                                                     int64
	CustomerName                                                string `json:"customer_name"`
	Due                                                         int64  `json:"due_date"`
	Page                                                        string `json:"hosted_invoice_url"`
	Total                                                       int64
	WithoutTax                                                  *int64 `json:"total_excluding_tax"`
	Paid                                                        int64  `json:"amount_paid"`
	Remaining                                                   int64  `json:"amount_remaining"`
	Moments                                                     struct {
		Finalized int64 `json:"finalized_at"`
		Paid      int64 `json:"paid_at"`
	} `json:"status_transitions"`
	Lines struct {
		Data []stripeLine
		More bool `json:"has_more"`
	}
}

type stripeCredit struct {
	ID, Number, Status, Currency, Customer, Invoice, Memo, PDF string
	Created, Total                                             int64
	WithoutTax                                                 *int64 `json:"total_excluding_tax"`
}

func stripeTotals(fields map[string]any, total int64, without *int64, code string) {
	fields["currency"], fields["gross"] = strings.ToUpper(code), stripeMoney(total, code)
	if without != nil {
		fields["net"], fields["tax"] = stripeMoney(*without, code), stripeMoney(total-*without, code)
	}
}

func listStripeInvoices(ctx context.Context, c *Client, emit func(Item) error) error {
	err := stripeList(ctx, c, "invoices", "invoice", nil, func(o stripeInvoice) string { return o.ID }, func(o stripeInvoice) error {
		lines := o.Lines.Data
		if o.Lines.More {
			lines = nil
			if err := eachStripe(ctx, c, "invoices/"+o.ID+"/lines", url.Values{}, func(l stripeLine) string { return l.ID }, func(l stripeLine) error {
				lines = append(lines, l)
				return nil
			}); err != nil {
				return err
			}
		}
		text := []string{"Stripe invoice", o.Number, o.CustomerName, o.Description}
		var kept []map[string]any
		for _, l := range lines {
			line := map[string]any{"text": cmp.Or(l.Description, "Item")}
			text = append(text, l.Description)
			if l.Quantity != nil {
				line["quantity"] = *l.Quantity
			}
			if l.Pricing.Price.Product != "" {
				line["item"] = l.Pricing.Price.Product
			}
			if !slices.ContainsFunc(l.Taxes, func(t struct {
				Behavior string `json:"tax_behavior"`
			}) bool {
				return t.Behavior == "inclusive"
			}) {
				line["net"] = stripeMoney(l.Amount, o.Currency)
				if unit, ok := new(big.Rat).SetString(l.Pricing.Unit); ok && unit.IsInt() && unit.Num().IsInt64() {
					line["price"] = stripeMoney(unit.Num().Int64(), o.Currency)
				}
			}
			kept = append(kept, line)
		}
		fields := map[string]any{"kind": "invoice", "number": o.Number, "party": o.Customer, "partyName": o.CustomerName, "title": o.Description, "footer": o.Footer,
			"issued": stripeDay(cmp.Or(o.Moments.Finalized, o.Created)), "due": stripeDay(o.Due), "paidOn": stripeDay(o.Moments.Paid), "lines": kept,
			"paid": stripeMoney(o.Paid, o.Currency), "open": stripeMoney(o.Remaining, o.Currency)}
		stripeTotals(fields, o.Total, o.WithoutTax, o.Currency)
		switch o.Status {
		case "draft":
			fields["state"] = "draft"
		case "void", "uncollectible":
			// Nobody expects the money of an uncollectible invoice any more.
			fields["state"], fields["stripeStatus"] = "cancelled", o.Status
			delete(fields, "open")
		case "paid":
			// Credit of the customer may have paid a part.
			fields["open"] = stripeMoney(0, o.Currency)
		}
		return emit(Item{ID: o.ID, Version: "1", Title: strings.Join(filled("Invoice "+o.Number, o.CustomerName), " · "), URL: cmp.Or(o.Page, "https://dashboard.stripe.com/invoices/"+o.ID),
			At: time.Unix(o.Created, 0), Text: strings.Join(filled(text...), "\n"), Record: record("papers", fields)})
	})
	if err != nil {
		return err
	}
	err = stripeList(ctx, c, "credit_notes", "credit_note", nil, func(o stripeCredit) string { return o.ID }, func(o stripeCredit) error {
		fields := map[string]any{"kind": "credit", "number": o.Number, "party": o.Customer, "of": o.Invoice, "title": o.Memo, "issued": stripeDay(o.Created), "open": stripeMoney(0, o.Currency)}
		stripeTotals(fields, o.Total, o.WithoutTax, o.Currency)
		if o.Status == "void" {
			fields["state"] = "cancelled"
		}
		return emit(Item{ID: o.ID, Version: "1", Title: "Credit note " + o.Number, URL: cmp.Or(o.PDF, "https://dashboard.stripe.com/invoices/"+o.Invoice), At: time.Unix(o.Created, 0),
			Text: strings.Join(filled("Stripe credit note", o.Number, o.Memo), "\n"), Record: record("papers", fields)})
	})
	if refused(err) {
		return nil
	}
	return err
}

// listStripeBalance makes an account of each currency that Stripe holds, with its lines since
// the start of last year. A fee is a line of its own.
func listStripeBalance(ctx context.Context, c *Client, emit func(Item) error) error {
	var balance struct {
		Available, Pending []struct {
			Amount   int64
			Currency string
		}
	}
	if err := c.get(ctx, stripeAPI+"balance", nil, &balance); err != nil {
		return err
	}
	now, has := time.Now().UTC(), map[string]int64{}
	for _, part := range slices.Concat(balance.Available, balance.Pending) {
		has[part.Currency] += part.Amount
	}
	for _, code := range slices.Sorted(func(yield func(string) bool) {
		for code := range has {
			if !yield(code) {
				return
			}
		}
	}) {
		name := "Stripe " + strings.ToUpper(code)
		if err := emit(Item{ID: "balance/" + code, Version: fmt.Sprint(has[code], now.Format(time.DateOnly)), Title: name, URL: "https://dashboard.stripe.com/balance", At: now, Text: "Money that Stripe holds",
			Record: record("accounts", map[string]any{"name": name, "kind": "service", "currency": strings.ToUpper(code), "balance": stripeMoney(has[code], code), "balanceOn": now.Format(time.DateOnly)})}); err != nil {
			return err
		}
	}
	from := time.Date(now.Year()-1, 1, 1, 0, 0, 0, 0, time.UTC)
	if c.Since.After(from) {
		from = c.Since
	}
	type entry struct {
		ID, Description, Currency, Type, Source string
		Amount, Fee, Created                    int64
	}
	return eachStripe(ctx, c, "balance_transactions", url.Values{"created[gte]": {fmt.Sprint(from.Unix())}}, func(o entry) string { return o.ID }, func(o entry) error {
		kind := strings.ReplaceAll(o.Type, "_", " ")
		line := func(id, text string, amount int64) error {
			return emit(Item{ID: id, Version: "1", Title: text, URL: "https://dashboard.stripe.com/balance", At: time.Unix(o.Created, 0), Text: "Stripe " + kind,
				Record: record("movements", map[string]any{"account": "balance/" + o.Currency, "day": stripeDay(o.Created), "amount": stripeMoney(amount, o.Currency), "name": "Stripe", "text": text, "reference": o.Source})})
		}
		if err := line(o.ID, cmp.Or(o.Description, kind), o.Amount); err != nil || o.Fee == 0 {
			return err
		}
		return line(o.ID+"/fee", "Stripe fee: "+cmp.Or(o.Description, kind), -o.Fee)
	})
}
