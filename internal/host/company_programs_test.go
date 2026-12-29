package host

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/connectors"
)

// The whole way of a connected account that has the customers and invoices already: it is
// offered, compared, chosen, copied, kept up to date, and left again.
func TestAConnectedAccountBecomesTheHome(t *testing.T) {
	f := newCompanyFixture(t)
	var mu sync.Mutex
	name := "Bakery Korn"
	f.serve = func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		defer mu.Unlock()
		body := map[string]string{
			"/v1/customers":       `{"data":[{"id":"cus_1","name":"` + name + `","email":"office@korn.test"}]}`,
			"/v1/customers/cus_1": `{"id":"cus_1","name":"` + name + `","email":"office@korn.test"}`,
			"/v1/events":          `{"data":[{"id":"e","type":"customer.updated","data":{"object":{"id":"cus_1","object":"customer"}}}]}`,
			"/v1/invoices":        `{"data":[{"id":"in_1","number":"K-1","status":"open","currency":"eur","customer":"cus_1","customer_name":"Bakery Korn","created":1796083200,"total":11900,"total_excluding_tax":10000,"amount_remaining":11900}]}`,
		}[r.URL.Path]
		if body == "" {
			body = `{"data":[]}`
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
	}
	accounts := f.desk.accounts
	if err := accounts.Start(); err != nil {
		t.Fatal(err)
	}
	// The owner did not want its invoices to be searched. Choosing it as a home reads them anyway.
	added, err := accounts.Add(t.Context(), connectors.Input{Service: "stripe", Values: map[string]string{"token": "synthetic"}, Index: &[]string{"customers"}})
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	ended := make(chan struct{})
	go func() { f.desk.followPrograms(ctx); close(ended) }()
	t.Cleanup(func() { stop(); <-ended })
	sees := func(what, args, want string) {
		t.Helper()
		var out string
		for end := time.Now().Add(20 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
			if raw, err := f.tool.Execute(t.Context(), []byte(args)); err != nil {
				out = err.Error()
			} else if out = raw; strings.Contains(out, want) {
				return
			}
		}
		t.Fatalf("%s: %s", what, out)
	}

	f.call(`{"operation":"setup","areas":[{"id":"money"}]}`)
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"name":"Korn","email":["office@korn.test"],"note":"Likes matt paper"}},{"operation":"put","collection":"parties","id":"lund","value":{"name":"Café Lund"}}]}`)
	sees("the account is offered", `{"operation":"overview"}`, `"accountsWithRecords":[{"id":"`+added.ID+`","name":"Stripe","gives":["parties","items","papers","accounts","movements"]}]`)
	sees("the comparison", `{"operation":"run","command":"area.compare","input":{"id":"customers","connection":"`+added.ID+`"}}`, `"both":1,"onlyKami":["Café Lund"]`)
	f.call(`{"operation":"setup","areas":[{"id":"customers","home":"outside","connection":"` + added.ID + `","connectionName":"Stripe"}]}`)
	sees("the customer Kami knew", `{"operation":"query","query":"SELECT id,name,note FROM parties ORDER BY id"}`, `["korn","Bakery Korn","Likes matt paper"]`)
	f.call(`{"operation":"setup","areas":[{"id":"invoices","home":"outside","connection":"` + added.ID + `","connectionName":"Stripe"}]}`)
	sees("the invoice", `{"operation":"query","query":"SELECT number,party,state,open FROM papers"}`, `["K-1","korn","open",11900]`)

	mu.Lock()
	name = "Bakery Korn AG"
	mu.Unlock()
	if err := accounts.Sync(added.ID); err != nil {
		t.Fatal(err)
	}
	sees("a change there", `{"operation":"query","query":"SELECT name FROM parties WHERE id='korn'"}`, "Bakery Korn AG")
	if _, err := f.tool.Execute(t.Context(), []byte(`{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"name":"Mine"}}]}`)); err == nil || !strings.Contains(err.Error(), "changed there") {
		t.Fatal("a copied name was changed here:", err)
	}
	f.call(`{"operation":"setup","areas":[{"id":"customers"}]}`)
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"name":"Mine"}}]}`)

	if err := accounts.Remove(t.Context(), added.ID); err != nil {
		t.Fatal(err)
	}
	sees("the account is gone", `{"operation":"overview"}`, "not connected any more")
	sees("its invoice stays", `{"operation":"query","query":"SELECT number FROM papers"}`, "K-1")
}
