package host

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/company"
	"kami/internal/connectors"
)

// openTo is the tool as somebody gets it whose rules open these areas. may has those in which
// they can have something changed, and whether they decide.
func (f *companyFixture) openTo(person string, areas []string, may map[string]bool) sharedCompanyTool {
	f.Helper()
	folder := filepath.Join(f.root, "chat-"+person)
	if err := os.MkdirAll(folder, 0o700); err != nil {
		f.Fatal(err)
	}
	scope := connectors.Scope{ReadOnly: true, AskFirst: true, Workspace: folder, Changes: map[string]bool{}, Origin: approvals.Origin{Chat: f.main, Shared: &approvals.Shared{Channel: "dm-" + person, Place: "dm", Sender: person, Person: person}}}
	for _, area := range areas {
		scope.Connections = append(scope.Connections, company.AreaPrefix+area)
		if decides, ok := may[area]; ok {
			scope.Changes[company.AreaPrefix+area] = decides
		}
	}
	return sharedCompanyTool{desk: f.desk, scope: func() (connectors.Scope, error) { return scope, nil }, folder: folder}
}

func (f *companyFixture) ask(tool sharedCompanyTool, args string) (string, error) {
	f.Helper()
	return tool.Execute(f.Context(), json.RawMessage(args))
}

func (f *companyFixture) shop() string {
	f.Helper()
	f.desk.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	f.call(`{"operation":"write","changes":[
{"operation":"put","collection":"business","id":"main","value":{"name":"Tinta Print","country":"DE","currency":"EUR","language":"de","taxRate":19,"minimumCash":{"amount":123456,"currency":"EUR"}}},
{"operation":"put","collection":"parties","id":"korn","value":{"name":"Bakery Korn","roles":["customer"],"email":["office@korn.test"],"note":"likes red"}},
{"operation":"put","collection":"parties","id":"ann","value":{"name":"Ann Berg","roles":["team"],"jobTitle":"Printer","note":"earns 3100"}},
{"operation":"put","collection":"categories","id":"wages","value":{"name":"Wages","kind":"wages"}},
{"operation":"put","collection":"accounts","id":"bank","value":{"name":"Bank","kind":"bank","currency":"EUR"}},
{"operation":"put","collection":"work","id":"ill","value":{"name":"Ann is ill","kind":"absence"}},
{"operation":"put","collection":"work","id":"fair","value":{"name":"Stand at the fair","kind":"project"}},
{"operation":"put","collection":"cases","id":"red","value":{"title":"Wrong red","state":"new","sender":"nora@korn.test"}}]}`)
	for _, area := range []string{"customers", "invoices", "money", "support", "people", "projects", "company"} {
		f.call(`{"operation":"run","command":"area.set","input":{"id":"` + area + `"}}`)
	}
	made := struct{ ID string }{}
	if err := json.Unmarshal([]byte(f.call(`{"operation":"run","command":"paper.save","input":{"kind":"invoice","party":"korn","lines":[{"text":"Menus","price":{"amount":2000,"currency":"EUR"}}]}}`)), &made); err != nil {
		f.Fatal(err)
	}
	return made.ID
}

func TestAChatSeesOnlyTheAreasThatAreOpenThere(t *testing.T) {
	f := newCompanyFixture(t)
	f.shop()
	secrets := []string{"3100", "123456", "Bank", "is ill", "likes red", "wages"}
	closed := []string{
		`{"operation":"list","collection":"accounts"}`, `{"operation":"list","collection":"movements"}`, `{"operation":"list","collection":"categories"}`, `{"operation":"list","collection":"business"}`,
		`{"operation":"run","command":"report","input":{"name":"balances"}}`, `{"operation":"run","command":"report","input":{"name":"profit"}}`, `{"operation":"run","command":"forecast"}`, `{"operation":"run","command":"map"}`, `{"operation":"run","command":"needs"}`,
		`{"operation":"guide","area":"money"}`, `{"operation":"describe","collection":"accounts"}`, `{"operation":"history","collection":"parties","id":"ann"}`, `{"operation":"run","command":"box.measure","input":{}}`, `{"operation":"run","command":"area.set","input":{"id":"stock"}}`,
	}
	for _, areas := range [][]string{{"support"}, {"invoices"}, {"projects", "customers"}, {"company"}, {"marketing"}} {
		tool := f.openTo("Eve", areas, nil)
		for _, args := range closed {
			if out, err := f.ask(tool, args); err == nil {
				t.Errorf("%v: %s gave %s", areas, args, out)
			}
		}
		if out, err := f.ask(tool, `{"operation":"describe"}`); err != nil || strings.Contains(out, "movement.") || strings.Contains(out, `"collection":"accounts"`) {
			t.Errorf("%v: %s %v", areas, out, err)
		}
		for _, collection := range []string{"parties", "work", "papers", "cases", "items"} {
			out, _ := f.ask(tool, `{"operation":"list","collection":"`+collection+`"}`)
			for _, secret := range secrets {
				if strings.Contains(out, secret) && !(secret == "likes red" && collection == "parties") {
					t.Errorf("%v: %s shows %q: %s", areas, collection, secret, out)
				}
			}
		}
		for _, args := range []string{`{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"name":"X"}}]}`, `{"operation":"run","command":"case.send","input":{"id":"red","text":"Hi"}}`, `{"operation":"run","command":"paper.save","input":{"kind":"quote"}}`} {
			if out, err := f.ask(tool, args); err == nil {
				t.Errorf("%v changed something: %s gave %s", areas, args, out)
			}
		}
	}
	// Notes about the team cannot be found by what is in them.
	tool := f.openTo("Eve", []string{"customers"}, nil)
	if out, err := f.ask(tool, `{"operation":"list","collection":"parties","search":"3100"}`); err != nil || strings.Contains(out, "Ann") || strings.Contains(out, "total") {
		t.Error(out, err)
	}
	if out, err := f.ask(tool, `{"operation":"list","collection":"parties"}`); err != nil || !strings.Contains(out, "Printer") || !strings.Contains(out, "office@korn.test") {
		t.Error(out, err)
	}
	if out, err := f.ask(f.openTo("Bob", []string{"people"}, nil), `{"operation":"list","collection":"work"}`); err != nil || !strings.Contains(out, "is ill") || strings.Contains(out, "fair") {
		t.Error(out, err)
	}
	if out, err := f.ask(f.openTo("Bob", []string{"money"}, nil), `{"operation":"run","command":"report","input":{"name":"balances"}}`); err != nil || !strings.Contains(out, "Bank") {
		t.Error(out, err)
	}
	if out, err := f.ask(f.openTo("Bob", []string{"money"}, nil), `{"operation":"guide","area":"money"}`); err != nil || len(out) < 200 {
		t.Error(out, err)
	}
}

func TestSomebodyInTheTeamRunsAnArea(t *testing.T) {
	f := newCompanyFixture(t)
	id := f.shop()
	f.connectMail()
	one := func() approvals.Request {
		t.Helper()
		waiting, err := f.asks.Waiting()
		if err != nil || len(waiting) != 1 {
			t.Fatal(waiting, err)
		}
		return waiting[0]
	}
	bob := f.openTo("Bob", []string{"invoices"}, map[string]bool{"invoices": true})
	must := func(args string) string {
		t.Helper()
		out, err := f.ask(bob, args)
		if err != nil {
			t.Fatal(args, err)
		}
		return out
	}
	must(`{"operation":"run","command":"paper.issue","input":{"id":"` + id + `"}}`)
	card := one()
	if card.Connection != "area:invoices" || card.Shared.Area != "area:invoices" || card.Shared.OwnerDecides || !strings.Contains(card.Title, "for Bob") {
		t.Fatalf("%+v %+v", card, card.Shared)
	}
	f.allow()
	// The mail goes out by the owner's account, which is not open to Bob. He decides on it all the same.
	if out := must(`{"operation":"run","command":"paper.send","input":{"id":"` + id + `"}}`); !strings.Contains(out, "Waiting for Bob") {
		t.Fatal(out)
	}
	card = one()
	if card.Connection != "google" || card.Shared.Area != "area:invoices" || card.Shared.OwnerDecides {
		t.Fatalf("%+v %+v", card, card.Shared)
	}
	f.allow()
	if sent := f.web.made(); len(sent) != 1 {
		t.Fatal(sent)
	}
	// To an address that nobody saved, only the owner decides.
	must(`{"operation":"run","command":"paper.send","input":{"id":"` + id + `","to":"else@else.test"}}`)
	if card = one(); !card.Shared.OwnerDecides {
		t.Fatalf("%+v", card.Shared)
	}
	if _, err := f.asks.Answer(card.ID, card.Hash, false); err != nil {
		t.Fatal(err)
	}
	<-f.reports
	if _, err := f.ask(bob, `{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"email":["bob@bob.test"]}}]}`); err == nil {
		t.Fatal("a customer's address belongs to another area")
	}
	// Ann may change things, but what cannot be undone waits for the owner.
	ann := f.openTo("Ann", []string{"invoices", "customers"}, map[string]bool{"invoices": false, "customers": false})
	if out, err := f.ask(ann, `{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"korn","value":{"phone":["040 1"]}}]}`); err != nil || !strings.Contains(out, "saved") {
		t.Fatal(out, err)
	}
	if out := f.call(`{"operation":"history","collection":"parties","id":"korn"}`); !strings.Contains(out, `"name":"Ann"`) {
		t.Fatal(out)
	}
	if _, err := f.ask(ann, `{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"ann","value":{"note":"earns 9000"}}]}`); err == nil {
		t.Fatal("she wrote into what she cannot see")
	}
	if _, err := f.ask(ann, `{"operation":"run","command":"paper.cancel","input":{"id":"`+id+`"}}`); err != nil {
		t.Fatal(err)
	}
	if card = one(); !card.Shared.OwnerDecides {
		t.Fatalf("%+v", card.Shared)
	}
	if _, err := f.asks.Answer(card.ID, card.Hash, false); err != nil {
		t.Fatal(err)
	}
	<-f.reports
	// Files come only from the folder of the chat and from records that are open there.
	outside := writeTemp(t, "secret.txt", "secret")
	for _, args := range []string{`{"operation":"keep_file","path":"` + outside + `"}`, `{"operation":"keep_file","path":"../../secret.txt"}`} {
		if out, err := f.ask(bob, args); err == nil {
			t.Error(args, out)
		}
	}
	if err := os.WriteFile(filepath.Join(bob.folder, "bill.txt"), []byte("a bill"), 0o600); err != nil {
		t.Fatal(err)
	}
	must(`{"operation":"keep_file","path":"bill.txt"}`)
	kept := struct{ File string }{}
	if err := json.Unmarshal([]byte(f.call(`{"operation":"keep_file","path":"`+outside+`"}`)), &kept); err != nil {
		t.Fatal(err)
	}
	if out, err := f.ask(bob, `{"operation":"take_file","file":"`+kept.File+`","path":"copy.txt"}`); err == nil {
		t.Error("a file of nobody was given", out)
	}
	database, err := f.desk.Open(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	paper := struct{ File struct{ File string } }{}
	record, err := database.Get(t.Context(), "papers", id)
	if err != nil || json.Unmarshal(record.Value, &paper) != nil || paper.File.File == "" {
		t.Fatal(record, err)
	}
	must(`{"operation":"take_file","file":"` + paper.File.File + `","path":"invoice.pdf"}`)
	if _, err := os.Stat(filepath.Join(bob.folder, "invoice.pdf")); err != nil {
		t.Error(err)
	}
}

func TestTheAreasCanBeOpenedLikeAccounts(t *testing.T) {
	f := newCompanyFixture(t)
	list := f.desk.openable(ruleAccounts(func() ([]connectors.Connection, error) {
		return []connectors.Connection{{ID: "google", Name: "Google", Access: connectors.Ask}}, nil
	}))
	if found, err := list(); err != nil || len(found) != 1 {
		t.Fatal(found, err)
	}
	f.shop()
	f.call(`{"operation":"run","command":"area.off","input":{"id":"support"}}`)
	found, err := list()
	if err != nil || len(found) != 7 || found[1].ID != "area:customers" || found[1].Account != "Tinta Print" {
		t.Fatal(found, err)
	}
	for _, one := range found {
		if one.ID == "area:support" {
			t.Error("an area that is off can be opened")
		}
	}
	for _, name := range f.desk.toolsFor(connectors.Scope{Connections: []string{"google"}}, nil, "") {
		t.Error("a chat without areas has the tool", name.Spec().Name)
	}
}
