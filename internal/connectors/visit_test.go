package connectors

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/internal/authorization"
	"kami/thirdparty/accounts"
)

// bank describes a service whose sign-in has a page of its own.
func bank(t *testing.T, id, visit string) {
	t.Helper()
	d, err := accounts.ReadDescription([]byte(`{"kami":1,"id":"` + id + `","name":"Bank","publisher":"Test","about":"Test","hosts":["bank.example"],
		"fields":[{"id":"bank","label":"Bank"},{"id":"key","label":"Key","secret":true},{"id":"session","label":"Session","filled":true}],
		"oauth":{"redirect":"https://back.example/","visit":` + visit + `}}`))
	if err != nil {
		t.Fatal(err)
	}
	service := d.Service(func(context.Context, accounts.Job, func(context.Context, string, json.RawMessage) (any, error)) (json.RawMessage, error) {
		return json.RawMessage(`{"name":"Harbor Bank"}`), nil
	})
	service.Every = time.Hour
	services := accounts.Catalog
	accounts.Catalog = append(slices.Clone(services), service)
	t.Cleanup(func() { accounts.Catalog = services })
}

// calls answers by path and remembers every request with its body.
func calls(f *fixture, answers map[string]string) func() []string {
	var made []string
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		var body []byte
		if r.Body != nil {
			body, _ = io.ReadAll(r.Body)
		}
		made = append(made, r.Method+" "+r.URL.RequestURI()+" "+string(body))
		if text, ok := answers[r.URL.Path]; ok {
			_, _ = io.WriteString(w, text)
			return
		}
		w.WriteHeader(404)
	})
	return func() []string { out := made; made = nil; return out }
}

// The owner chooses a bank, signs in on its page and comes back with a code. The access ends
// at a day, and the service hears of it when the connection is removed.
func TestASignInAtABank(t *testing.T) {
	f := newFixture(t)
	bank(t, "bank-europe", `{"choose":{"request":{"method":"GET","url":"https://bank.example/banks"},"list":"banks","name":"name","field":"bank","longest":"most"},"days":180,
		"open":{"method":"POST","url":"https://bank.example/open","json":{"bank":{"name":"{bank}"},"until":"{until}","state":"{state}","back":"{redirect}","key":["{key}"]}},"page":"url",
		"finish":{"method":"POST","url":"https://bank.example/finish","json":{"code":"{code}"}},"access":"session","until":"ends","keep":{"session":"session"},
		"end":{"method":"DELETE","url":"https://bank.example/sessions/{access}"}}`)
	ends := time.Now().UTC().Add(80 * 24 * time.Hour).Truncate(time.Second)
	made := calls(f, map[string]string{"/banks": `{"banks":[{"name":"Harbor Bank","most":7776000},{"name":"Harbour"}]}`, "/open": `{"url":"https://bank.example/page"}`,
		"/finish": `{"session":"s-1","ends":"` + ends.Format(time.RFC3339) + `"}`, "/sessions/s-1": `{}`})
	c, err := f.Add(t.Context(), Input{Service: "bank-europe", Values: map[string]string{"bank": "harbor bank", "key": "k-1"}})
	if err != nil || c.Status != NeedsSignIn || c.Method != App {
		t.Fatalf("%+v %v", c, err)
	}
	out, err := f.authorization.Begin(t.Context(), record(c.ID), "browser", authorization.Interaction{Prompt: func(_ context.Context, p authorization.Prompt) (string, error) {
		if p.Loopback.AuthorizationURL != "https://bank.example/page" {
			t.Error(p.Loopback.AuthorizationURL)
		}
		return p.Loopback.RedirectURI + "?" + url.Values{"code": {"c-1"}, "state": {p.Loopback.State}}.Encode(), nil
	}})
	if err != nil || out.Status != "authorized" {
		t.Fatal(out, err)
	}
	asked := made()
	var opened struct {
		Bank  struct{ Name string }
		Until time.Time
		Back  string
		Key   []string
	}
	if len(asked) != 3 || json.Unmarshal([]byte(strings.SplitN(asked[1], " ", 3)[2]), &opened) != nil || opened.Bank.Name != "Harbor Bank" || opened.Back != "https://back.example/" || opened.Key[0] != "k-1" || !strings.Contains(asked[2], `"c-1"`) {
		t.Fatal(asked)
	}
	// This bank allows 90 days at most.
	if left := time.Until(opened.Until); left > 90*24*time.Hour || left < 89*24*time.Hour {
		t.Fatal(opened.Until)
	}
	if c, _ = f.get(t, c.ID); c.Status != Connected || c.Account != "Harbor Bank" || !c.Until.Equal(ends) || c.Values["session"] != "s-1" || c.Values["bank"] != "Harbor Bank" {
		t.Fatalf("%+v", c)
	}
	if err := f.Remove(t.Context(), c.ID); err != nil {
		t.Fatal(err)
	}
	if asked := made(); len(asked) != 1 || asked[0] != "DELETE /sessions/s-1 " {
		t.Fatal(asked)
	}
}

// Another service sends nobody back, so Kami asks until the owner is done. A later sign-in
// repairs the access there is.
func TestASignInThatIsAskedFor(t *testing.T) {
	f := newFixture(t)
	bank(t, "bank-america", `{"open":{"method":"POST","url":"https://bank.example/open"},"again":{"method":"POST","url":"https://bank.example/again","json":{"access":"{access}"}},"page":"url",
		"poll":{"request":{"method":"GET","url":"https://bank.example/state?page={open.id}"},"result":"list.0.token","ended":"list.0.ended"},
		"finish":{"method":"POST","url":"https://bank.example/finish","json":{"token":"{result}"}},"access":"access"}`)
	f.Service.options.Pause = time.Millisecond
	answers := map[string]string{"/open": `{"id":"p 1","url":"https://bank.example/page"}`, "/again": `{"id":"p2","url":"https://bank.example/repair"}`, "/state": `{"list":[{"token":"t-1"}]}`, "/finish": `{"access":"a-1"}`}
	made := calls(f, answers)
	c, err := f.Add(t.Context(), Input{Service: "bank-america", Values: map[string]string{"bank": "Harbor", "key": "k-1"}})
	if err != nil {
		t.Fatal(err)
	}
	signIn := func() (string, error) {
		page := ""
		_, err := f.authorization.Begin(t.Context(), record(c.ID), "browser", authorization.Interaction{Notify: func(_ context.Context, n authorization.Notice) error { page = n.URL; return nil }})
		return page, err
	}
	if page, err := signIn(); err != nil || page != "https://bank.example/page" {
		t.Fatal(page, err)
	}
	if asked := made(); len(asked) != 3 || asked[1] != "GET /state?page=p+1 " || asked[2] != `POST /finish {"token":"t-1"}` {
		t.Fatal(asked)
	}
	answers["/state"] = `{"list":[{"ended":"now"}]}`
	if page, err := signIn(); err != nil || page != "https://bank.example/repair" {
		t.Fatal(page, err)
	}
	if asked := made(); len(asked) != 2 || asked[0] != `POST /again {"access":"a-1"}` {
		t.Fatal(asked)
	}
	if g, err := f.grant(c.ID); err != nil || g.Access != "a-1" || g.Label != "Harbor Bank" {
		t.Fatal(g, err)
	}
	// The access is gone there, so a new one is made, and leaving that page is no sign-in.
	delete(answers, "/again")
	if page, err := signIn(); err == nil || page != "https://bank.example/page" {
		t.Fatal(page, err)
	}
	if c, _ = f.get(t, c.ID); c.Status != Connected {
		t.Fatalf("a sign-in that was left ended the one there was: %+v", c)
	}
}

// Banks list only the last months. What is older stays.
func TestOldBankLinesStay(t *testing.T) {
	f := newFixture(t)
	services := accounts.Catalog
	t.Cleanup(func() { accounts.Catalog = services })
	list := []accounts.Item{customer("1", "Old"), customer("2", "New")}
	accounts.Catalog = append(slices.Clone(services), accounts.Service{ID: "crm", Name: "Bank", Hosts: []string{"crm.test"}, Fields: []accounts.Field{{ID: "token", Secret: true}},
		Sources: []accounts.Source{{ID: "bank", Name: "Lines", Records: []string{"parties"}, Recent: true, List: func(_ context.Context, _ *accounts.Client, emit func(accounts.Item) error) error {
			for _, item := range list {
				if err := emit(item); err != nil {
					return err
				}
			}
			return nil
		}}},
		Whoami: func(context.Context, *accounts.Client) (string, error) { return "me", nil }})
	c, err := f.Add(t.Context(), Input{Service: "crm", Values: map[string]string{"token": "x"}})
	if err != nil {
		t.Fatal(err)
	}
	until(t, "the first look", func() bool {
		now, _ := f.get(t, c.ID)
		return !now.Syncing && len(now.Indexed) > 0 && now.Indexed[0].Items == 2
	})
	if err := f.syncAll(t.Context(), c.ID); err != nil {
		t.Fatal(err)
	}
	list = list[1:]
	if err := f.syncAll(t.Context(), c.ID); err != nil {
		t.Fatal(err)
	}
	if out, _ := kept(t, f.Service, c.ID, 0); out != "1 Old, 2 New" {
		t.Fatal(out)
	}
}
