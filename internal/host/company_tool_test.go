package host

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/connectors"
	"kami/internal/shared"
)

type companyFixture struct {
	*appChatFixture
	desk    *companyDesk
	asks    *approvals.Service
	reports chan approvals.Request
	tool    companyTool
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
	f.desk.connect(f.asks, scheduledFor(t, f.root, f.topics), f.topics)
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

func writeTemp(t *testing.T, name, text string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}
