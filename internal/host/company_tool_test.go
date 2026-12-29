package host

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/authorization"
	"kami/internal/connectors"
	"kami/internal/credentials"
	"kami/internal/shared"
)

type companyFixture struct {
	*appChatFixture
	desk    *companyDesk
	asks    *approvals.Service
	reports chan approvals.Request
	tool    companyTool
	web     *todoist // Every account that a test connects, without serve.
	serve   func(*http.Request) (*http.Response, error)
	keys    *credentials.Store
}

type servedAccounts struct{ f *companyFixture }

func servedBy(f *companyFixture) http.RoundTripper { return servedAccounts{f} }

func (s servedAccounts) RoundTrip(r *http.Request) (*http.Response, error) {
	if s.f.serve != nil {
		return s.f.serve(r)
	}
	return s.f.web.RoundTrip(r)
}

func newCompanyFixture(t *testing.T) *companyFixture {
	t.Helper()
	f := &companyFixture{appChatFixture: newAppChatFixture(t), reports: make(chan approvals.Request, 4)}
	var err error
	f.asks, err = approvals.Open(approvals.Options{Path: filepath.Join(f.root, "approvals.sqlite"), Report: func(_ context.Context, r approvals.Request) error { f.reports <- r; return nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.asks.Close(context.Background()) })
	f.native.SaveArchive = func(context.Context, string) error { return nil }
	f.desk = openCompany(filepath.Join(f.root, ".dsh"), f.store, f.native)
	t.Cleanup(func() { _ = f.desk.Shared.Close() })
	f.desk.ready = fstest.MapFS{
		"customers/kami.json":       {Data: []byte(`{"name":"Customers","shared":{"company":{"write":["parties"]}}}`)},
		"customers/page/index.html": {Data: []byte(`<!doctype html><p>Customers`)},
	}
	if f.keys, err = credentials.Open(filepath.Join(f.root, "credentials.yaml"), credentials.Options{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.keys.Close() })
	f.web = &todoist{}
	accounts, err := connectors.Open(t.Context(), connectors.Options{Path: filepath.Join(f.root, "connectors.sqlite"), Credentials: f.keys, Authorization: authorization.New(f.keys), Transport: servedBy(f), Approvals: f.asks})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = accounts.Close() })
	f.desk.connect(f.asks, scheduledFor(t, f.root, f.topics), f.topics, accounts, func() string { return f.main })
	if err := f.asks.Start(); err != nil {
		t.Fatal(err)
	}
	f.tool = companyTool{desk: f.desk, author: "Kami", scope: func(context.Context) connectors.Scope {
		return connectors.Scope{All: true, Origin: approvals.Origin{Chat: f.main}}
	}}
	return f
}

func (f *companyFixture) call(args string) string {
	f.Helper()
	out, err := f.tool.Execute(f.Context(), json.RawMessage(args))
	if err != nil {
		f.Fatalf("%s: %v", args, err)
	}
	return out
}

func (f *companyFixture) installed() []apps.App {
	f.Helper()
	list, err := f.store.List(f.Context())
	if err != nil {
		f.Fatal(err)
	}
	return list
}

func (f *companyFixture) allow() approvals.Request {
	f.Helper()
	waiting, err := f.asks.Waiting()
	if err != nil || len(waiting) != 1 {
		f.Fatal(waiting, err)
	}
	if _, err := f.asks.Answer(waiting[0].ID, waiting[0].Hash, true); err != nil {
		f.Fatal(err)
	}
	select {
	case r := <-f.reports:
		if r.State != approvals.Done {
			f.Fatalf("%+v", r)
		}
		return r
	case <-time.After(10 * time.Second):
		f.Fatal("the request was not carried out")
		return approvals.Request{}
	}
}

func TestOneAreaIsSetUpAtOnce(t *testing.T) {
	f := newCompanyFixture(t)
	if out := f.call(`{"operation":"overview"}`); !strings.Contains(out, `"exists":false`) || f.desk.Exists() || len(f.desk.section(t.Context())) != 0 {
		t.Fatal("looking made a company", out)
	}
	out := f.call(`{"operation":"setup","business":{"name":"Tinta Print","country":"PT"},"areas":[{"id":"customers"}]}`)
	if !strings.Contains(out, "with the App customers") || !strings.Contains(out, `"suggestedTasks":[{"title":"Follow-ups"`) {
		t.Fatal(out)
	}
	list := f.installed()
	if len(list) != 1 || list[0].Title != "Customers" || !list[0].Published {
		t.Fatalf("%+v", list)
	}
	if out := f.call(`{"operation":"overview"}`); !strings.Contains(out, `"state":"on"`) || !strings.Contains(out, "Tinta Print") || !strings.Contains(out, list[0].ID) {
		t.Fatal(out)
	}
	if section := f.desk.section(t.Context()); len(section) != 1 || !strings.Contains(section[0].Text, "customers") {
		t.Fatal(section)
	}
	// Deleted by the owner, it comes back only when they set the area up again.
	if err := f.store.Delete(t.Context(), list[0].ID); err != nil {
		t.Fatal(err)
	}
	f.desk.start(t.Context())
	if list := f.installed(); len(list) != 0 {
		t.Fatal("a deleted App came back", list)
	}
	f.call(`{"operation":"setup","areas":[{"id":"customers"}]}`)
	if list := f.installed(); len(list) != 1 {
		t.Fatal("the App did not come back", list)
	}
}

func TestSeveralAreasAreOneCard(t *testing.T) {
	f := newCompanyFixture(t)
	out := f.call(`{"operation":"setup","business":{"name":"Tinta Print"},"areas":[{"id":"customers","how":"I found 38 in your mail"},{"id":"company"}]}`)
	if !strings.Contains(out, `"pending":true`) || f.desk.Exists() {
		t.Fatal("it did not wait", out)
	}
	waiting, _ := f.asks.Waiting()
	if len(waiting) != 1 || waiting[0].Title != "Set up Tinta Print like this?" || !strings.Contains(waiting[0].Detail, "Customers\nIn Kami. I found 38 in your mail") || !strings.Contains(waiting[0].Detail, "Follow-ups") {
		t.Fatalf("%+v", waiting)
	}
	if r := f.allow(); !strings.Contains(r.Outcome, "scheduled tasks in the topic Customers: Follow-ups") {
		t.Fatal(r.Outcome)
	}
	tasks := ofTopic(t, f.desk.planned, "customers")
	if len(tasks) != 2 {
		t.Fatalf("%+v", tasks)
	}
	// Setting up again adds nothing twice.
	f.call(`{"operation":"setup","areas":[{"id":"customers"}],"tasks":true}`)
	if again := ofTopic(t, f.desk.planned, "customers"); len(again) != 2 {
		t.Fatalf("%+v", again)
	}
}

func TestTheCompanyToolWritesAndFinds(t *testing.T) {
	f := newCompanyFixture(t)
	if _, err := f.tool.Execute(t.Context(), json.RawMessage(`{"operation":"list","collection":"parties"}`)); err == nil || !strings.Contains(err.Error(), "Use setup first") {
		t.Fatal(err)
	}
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"parties","id":"p1","value":{"name":"Nora Example","email":["nora@example.com"],"shoeSize":38}}]}`)
	if out := f.call(`{"operation":"list","collection":"parties","search":"nora"}`); !strings.Contains(out, `"total":1`) || !strings.Contains(out, `"extra":{"shoeSize":38}`) {
		t.Fatal(out)
	}
	if out := f.call(`{"operation":"query","query":"SELECT name FROM parties"}`); !strings.Contains(out, "Nora Example") {
		t.Fatal(out)
	}
	if out := f.call(`{"operation":"define","define":{"collection":"parties","fields":[{"name":"shoeSize","title":"Shoe size","kind":"number"}]}}`); !strings.Contains(out, "shoeSize") {
		t.Fatal(out)
	}
	if out := f.call(`{"operation":"history","collection":"parties","id":"p1"}`); !strings.Contains(out, `"kind":"kami"`) || !strings.Contains(out, f.main) {
		t.Fatal(out)
	}
	path := filepath.Join(t.TempDir(), "copy.html")
	kept := struct{ File string }{}
	if err := json.Unmarshal([]byte(f.call(`{"operation":"keep_file","path":"`+writeTemp(t, "note.html", "hello")+`"}`)), &kept); err != nil || kept.File == "" {
		t.Fatal(kept, err)
	}
	if out := f.call(`{"operation":"take_file","file":"` + kept.File + `","path":"` + path + `"}`); !strings.Contains(out, "note.html") {
		t.Fatal(out)
	}
	// Reading only.
	f.tool.scope = func(context.Context) connectors.Scope { return connectors.Scope{All: true, ReadOnly: true} }
	for _, args := range []string{`{"operation":"write","changes":[{"operation":"delete","collection":"parties","id":"p1"}]}`, `{"operation":"run","command":"area.off","input":{"id":"customers"}}`} {
		if _, err := f.tool.Execute(t.Context(), json.RawMessage(args)); err == nil {
			t.Error("a reader made a change", args)
		}
	}
	f.call(`{"operation":"run","command":"party.twins"}`)
}

func TestManyDeletionsWaitForTheOwner(t *testing.T) {
	f := newCompanyFixture(t)
	database, err := f.desk.Make(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	var add, remove []shared.Mutation
	for i := range manyDeletions + 1 {
		id := string(rune('a' + i))
		add = append(add, shared.Mutation{ChangeID: "add" + id, Operation: "put", Collection: "parties", ID: id, Value: json.RawMessage(`{"name":"Guest ` + id + `"}`)})
		remove = append(remove, shared.Mutation{Operation: "delete", Collection: "parties", ID: id})
	}
	if _, err := database.Write(t.Context(), shared.Author{Kind: "owner"}, add); err != nil {
		t.Fatal(err)
	}
	args, _ := json.Marshal(map[string]any{"operation": "write", "changes": remove})
	if out := f.call(string(args)); !strings.Contains(out, "pending") {
		t.Fatal(out)
	}
	if page, _ := database.List(t.Context(), "parties", shared.ListOptions{}); page.Total != manyDeletions+1 {
		t.Fatal("it did not wait")
	}
	f.allow()
	if page, _ := database.List(t.Context(), "parties", shared.ListOptions{}); page.Total != 0 {
		t.Fatal("nothing was deleted", page.Total)
	}
}

// connectMail adds a signed-in Google account, as the sign-in leaves it.
func (f *companyFixture) connectMail() {
	f.Helper()
	db, err := sql.Open("sqlite", filepath.Join(f.root, "connectors.sqlite"))
	if err != nil {
		f.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO connections(id,data) VALUES('google','{"id":"google","service":"google","method":"app","name":"Google","account":"me@tinta.test","access":"ask"}')`); err != nil {
		f.Fatal(err)
	}
	if _, err := f.keys.ModifyRecord(f.Context(), "connector/google", func(*credentials.Record) (*credentials.Record, error) {
		return &credentials.Record{Kind: "grant", Payload: json.RawMessage(`{"access":"synthetic","refresh":"synthetic","write":true}`)}, nil
	}); err != nil {
		f.Fatal(err)
	}
}

// An invoice goes from the App to a mail card in the main chat, and the button sends it and
// notes it on the invoice.
func TestAnInvoiceIsMailedFromTheCard(t *testing.T) {
	f := newCompanyFixture(t)
	f.desk.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"business","id":"main","value":{"name":"Tinta Print","country":"DE","currency":"EUR","language":"de","taxRate":19}},{"operation":"put","collection":"parties","id":"korn","value":{"name":"Bakery Korn","email":["office@korn.test"]}}]}`)
	made := struct{ ID string }{}
	if err := json.Unmarshal([]byte(f.call(`{"operation":"run","command":"paper.save","input":{"kind":"invoice","party":"korn","lines":[{"text":"Menus","price":{"amount":2000,"currency":"EUR"}}]}}`)), &made); err != nil {
		t.Fatal(err)
	}
	database, err := f.desk.Open(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	app := shared.Author{Kind: "owner", Name: "Invoices"}
	input := json.RawMessage(`{"id":"` + made.ID + `"}`)
	if _, err := database.Run(t.Context(), app, "", "paper.issue", input); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Run(t.Context(), app, "", "paper.send", input); err == nil || !strings.Contains(err.Error(), "no connected account can send mail") {
		t.Fatal(err)
	}
	f.connectMail()
	if _, err := database.Run(t.Context(), app, "", "paper.send", input); err != nil {
		t.Fatal(err)
	}
	if waiting, err := f.asks.WaitingIn(f.main); err != nil || len(waiting) != 1 || len(f.web.made()) != 0 {
		t.Fatal(waiting, err, f.web.made())
	}
	f.allow()
	if sent := f.web.made(); len(sent) != 1 || !strings.HasSuffix(sent[0], "/messages/send") {
		t.Fatal(sent)
	}
	if out := f.call(`{"operation":"query","query":"SELECT p.sentTo, t.kind FROM papers p JOIN touches t ON t.paper=p.id"}`); !strings.Contains(out, `["office@korn.test","mail"]`) {
		t.Fatal(out)
	}
}

func TestAnAnswerIsMailedFromTheCard(t *testing.T) {
	f := newCompanyFixture(t)
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"business","id":"main","value":{"name":"Tinta Print","person":"Ann"}},{"operation":"put","collection":"cases","id":"red","value":{"title":"Wrong red","state":"new","sender":"nora@korn.test","messages":[{"from":"them","text":"It is too dark"}]}}]}`)
	f.connectMail()
	database, err := f.desk.Open(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	app := shared.Author{Kind: "owner", Name: "Support"}
	if _, err := database.Run(t.Context(), app, "", "case.send", json.RawMessage(`{"id":"red"}`)); err == nil || !strings.Contains(err.Error(), "no answer yet") {
		t.Fatal(err)
	}
	if _, err := database.Run(t.Context(), app, "", "case.send", json.RawMessage(`{"id":"red","text":"We print them again.","solve":true}`)); err != nil {
		t.Fatal(err)
	}
	if out := f.call(`{"operation":"query","query":"SELECT state, draft FROM cases"}`); !strings.Contains(out, `["new","We print them again."]`) {
		t.Fatal("it is answered only when the mail went out: " + out)
	}
	f.allow()
	if sent := f.web.made(); len(sent) != 1 || !strings.HasSuffix(sent[0], "/messages/send") {
		t.Fatal(sent)
	}
	if out := f.call(`{"operation":"query","query":"SELECT state, draft, json_extract(messages,'$[1].text'), json_extract(messages,'$[1].by') FROM cases"}`); !strings.Contains(out, `["solved",null,"We print them again.","Ann"]`) {
		t.Fatal(out)
	}
}

func writeTemp(t *testing.T, name, text string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// A reminder waits once however often the task runs. When the owner allows it always, the next
// ones to anybody go out by themselves, but only those that Kami wrote.
func TestRemindersMayGoOutByThemselves(t *testing.T) {
	f := newCompanyFixture(t)
	f.desk.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	f.connectMail()
	f.call(`{"operation":"write","changes":[{"operation":"put","collection":"business","id":"main","value":{"name":"Tinta Print","country":"DE","currency":"EUR","language":"de","taxRate":19,"paymentDays":14}},{"operation":"put","collection":"parties","id":"korn","value":{"name":"Bakery Korn","email":["office@korn.test"]}},{"operation":"put","collection":"parties","id":"mill","value":{"name":"Mill","email":["mill@mill.test"]}}]}`)
	late := func(party string) string {
		t.Helper()
		made := struct{ ID string }{}
		if err := json.Unmarshal([]byte(f.call(`{"operation":"run","command":"paper.save","input":{"kind":"invoice","party":"`+party+`","lines":[{"text":"Menus","price":{"amount":2000,"currency":"EUR"}}]}}`)), &made); err != nil {
			t.Fatal(err)
		}
		database, err := f.desk.Open(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		issue := `{"id":"` + made.ID + `","date":"` + time.Now().AddDate(0, 0, -30).Format(time.DateOnly) + `"}`
		if _, err := database.Run(t.Context(), shared.Author{Kind: "owner"}, "", "paper.issue", json.RawMessage(issue)); err != nil {
			t.Fatal(err)
		}
		return made.ID
	}
	f.tool.scope = func(context.Context) connectors.Scope {
		return connectors.Scope{All: true, Unattended: true, Origin: approvals.Origin{Chat: f.main, TaskIDs: []string{"late-invoices"}}}
	}
	remind := func(id, more string) string {
		t.Helper()
		return f.call(`{"operation":"run","command":"paper.send","input":{"id":"` + id + `","reminder":true` + more + `}}`)
	}
	one := func() approvals.Request {
		t.Helper()
		waiting, err := f.asks.WaitingHeld()
		if err != nil || len(waiting) != 1 {
			t.Fatal(waiting, err)
		}
		return waiting[0]
	}
	korn := late("korn")
	remind(korn, "")
	first := one()
	if out := remind(korn, ""); !strings.Contains(out, "already") || one().Hash != first.Hash {
		t.Fatal(out)
	}
	if out := remind(korn, `,"text":"Dear Korn, please pay."`); !strings.Contains(out, "took the place") || !strings.Contains(one().Detail, "Dear Korn") {
		t.Fatal(out)
	}
	if lasting, ok := f.asks.Lasting(one()); !ok || lasting.Name == connectors.Reminders {
		t.Fatal("words that Kami did not choose itself", lasting, ok)
	}
	remind(korn, "")
	r := one()
	if lasting, ok := f.asks.Lasting(r); !ok || lasting.Name != connectors.Reminders || !lasting.Message {
		t.Fatal(lasting, ok)
	}
	if _, err := f.asks.AnswerAlways(r.ID, r.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if done := <-f.reports; done.State != approvals.Done {
		t.Fatalf("%+v", done)
	}
	mill := late("mill")
	if out := remind(mill, ""); !strings.Contains(out, "allows this every time") {
		t.Fatal(out)
	}
	if done := <-f.reports; done.State != approvals.Done || done.AnsweredBy != approvals.ByStanding || len(f.web.made()) != 2 {
		t.Fatalf("%+v %v", done, f.web.made())
	}
	// A second one on the same day, or with other words, asks.
	remind(mill, "")
	r = one()
	if _, err := f.asks.Answer(r.ID, r.Hash, false); err != nil {
		t.Fatal(err)
	}
	<-f.reports
	remind(late("korn"), `,"to":"else@else.test"`)
	one()
	if len(f.web.made()) != 2 {
		t.Fatal(f.web.made())
	}
}
