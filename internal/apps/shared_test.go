package apps

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/shared"
)

func withShared(t *testing.T, s *Store) *shared.Database {
	t.Helper()
	s.Shared = shared.New(filepath.Join(t.TempDir(), "shared"))
	t.Cleanup(func() { s.Shared.Close() })
	d, err := s.Shared.Make(t.Context(), "home")
	if err != nil {
		t.Fatal(err)
	}
	s.Shared.Register("home", shared.Command{Name: "count", Run: func(ctx context.Context, tx *shared.Tx, _ json.RawMessage) (any, error) {
		all, err := tx.All(ctx, "things", nil)
		return len(all), err
	}})
	for _, name := range []string{"things", "secrets"} {
		if _, err := d.Define(t.Context(), shared.Definition{Collection: name, Fields: []shared.Field{{Name: "name", Kind: "text", Needed: true, Search: true}, {Name: "price", Kind: "amount"}, {Name: "receipt", Kind: "file"}}}); err != nil {
			t.Fatal(err)
		}
	}
	return d
}

const usesHome = `{"shared":{"home":{"read":["things"],"write":["things"],"run":["count"]}}}`

func TestTwoAppsUseOneSharedDatabase(t *testing.T) {
	s, _ := testStore(t)
	d := withShared(t, s)
	apps := make([]App, 2)
	for i, title := range []string{"Budget", "Shopping"} {
		app, err := s.Create(t.Context(), title, "")
		if err != nil {
			t.Fatal(err)
		}
		change(t, s, app, map[string]string{"kami.json": usesHome})
		apps[i] = app
	}
	one, two := "/v1/apps/"+apps[0].ID+"/shared/home/", "/v1/apps/"+apps[1].ID+"/shared/home/"
	networkCall(t, s, "POST", one+"records", `{"changes":[{"changeId":"a","operation":"put","collection":"things","id":"tea","value":{"name":"Green tea","price":{"amount":420,"currency":"EUR"},"shelf":3}}]}`, 200)
	if got := networkCall(t, s, "GET", two+"records/things?q=gre&orderBy=name", "", 200); !strings.Contains(got, `"extra":{"shelf":3}`) || !strings.Contains(got, `"total":1`) {
		t.Fatal(got)
	}
	if got := networkCall(t, s, "GET", two+"sum/things?field=price", "", 200); !strings.Contains(got, `{"currency":"EUR","sum":420,"count":1}`) {
		t.Fatal(got)
	}
	if got := networkCall(t, s, "POST", two+"commands/count", `{"input":{}}`, 200); got != `{"output":1}` {
		t.Fatal(got)
	}
	if got := networkCall(t, s, "GET", two+"history/things/tea", "", 200); !strings.Contains(got, `"name":"Budget"`) {
		t.Fatal(got)
	}
	if got := networkCall(t, s, "POST", two+"records", `{"changes":[{"changeId":"b","operation":"put","collection":"things","value":{"name":"x","price":3}}]}`, 400); !strings.Contains(got, `"field":"price"`) || !strings.Contains(got, `"reason":"expects whole cents`) || !strings.Contains(got, `"error":"shared_record_invalid"`) {
		t.Fatal(got)
	}
	// Only what kami.json names.
	networkCall(t, s, "GET", two+"records/secrets", "", 403)
	networkCall(t, s, "POST", two+"records", `{"changes":[{"changeId":"c","operation":"put","collection":"secrets","value":{"name":"x"}}]}`, 403)
	if got := networkCall(t, s, "GET", two+"definitions", "", 200); strings.Contains(got, "secrets") || !strings.Contains(got, `"kind":"amount"`) {
		t.Fatal(got)
	}
	networkCall(t, s, "GET", "/v1/apps/"+apps[0].ID+"/shared/office/definitions", "", 404)

	// A receipt stays when the App that took it is deleted, and every App of the database shows it.
	upload, err := s.ImportAsset(t.Context(), apps[0].ID, "receipt.txt", strings.NewReader("Tea 4.20"))
	if err != nil {
		t.Fatal(err)
	}
	var file shared.File
	if err := json.Unmarshal([]byte(networkCall(t, s, "POST", one+"keep", `{"assetId":"`+upload.ID+`"}`, 200)), &file); err != nil {
		t.Fatal(err)
	}
	networkCall(t, s, "POST", one+"records", `{"changes":[{"changeId":"d","operation":"patch","collection":"things","id":"tea","value":{"receipt":{"file":"`+file.File+`","name":"receipt.txt"}}}]}`, 200)
	if err := s.Delete(t.Context(), apps[0].ID); err != nil {
		t.Fatal(err)
	}
	if got := networkCall(t, s, "GET", "/v1/apps/"+apps[1].ID+"/assets/"+file.File+"/content", "", 200); got != "Tea 4.20" {
		t.Fatal(got)
	}
	if got := networkCall(t, s, "GET", "/v1/apps/"+apps[1].ID+"/assets/"+file.File, "", 200); !strings.Contains(got, `"status":"ready"`) {
		t.Fatal(got)
	}
	if _, err := d.Get(t.Context(), "things", "tea"); err != nil {
		t.Fatal(err)
	}
}

func TestAnAppFromTheMarketUsesSharedDataOnlyWhenTheOwnerAllowsIt(t *testing.T) {
	s, _ := networkStore(t, t.TempDir())
	withShared(t, s)
	app := importApp(t, s, usesHome, nil)
	path := "/v1/apps/" + app.ID + "/shared/home/"
	networkCall(t, s, "GET", path+"records/things", "", 403)
	view, err := s.GrantsView(t.Context(), app.ID)
	if err != nil || len(view.DeclaredShared["home"].Write) != 1 || view.Shared != nil {
		t.Fatalf("%+v %v", view, err)
	}
	allowGrants(t, s, app.ID, Grants{Shared: SharedNeeds{"home": {Read: []string{"things", "secrets"}}}})
	networkCall(t, s, "GET", path+"records/things", "", 200)
	networkCall(t, s, "GET", path+"records/secrets", "", 403) // It does not ask for them.
	networkCall(t, s, "POST", path+"records", `{"changes":[{"changeId":"a","operation":"put","collection":"things","value":{"name":"x"}}]}`, 403)
	networkCall(t, s, "POST", path+"commands/count", `{}`, 403)
}

func TestAJobUsesASharedDatabase(t *testing.T) {
	f := newJobFixture(t, runNode)
	d := withShared(t, f.store)
	app, _ := f.store.Create(t.Context(), "Prices", "")
	f.start()
	f.publish(app.ID, map[string]string{"kami.json": `{"jobs":[{"name":"prices","script":"prices.mjs","everyMinutes":60}],` + usesHome[1:], "prices.mjs": `
const home = kami.shared('home'), things = home.collection('things')
let why
try { await things.put({ price: 1 }) } catch (error) { why = error.field + ' ' + error.code }
await things.put({ name: 'Bread', price: { amount: 300, currency: 'EUR' } }, 'bread')
const [sum] = await things.sum('price', { where: { name: 'Bread' } }), found = await things.search('bre')
await things.put({ name: [why, sum.sum, found.length, await home.run('count')].join(', ') }, 'report')
`})
	f.until("the job", func() bool {
		record, err := d.Get(context.Background(), "things", "report")
		if err == nil && string(record.Value) != `{"name":"price shared_record_invalid, 300, 1, 1"}` {
			t.Fatalf("%s", record.Value)
		}
		return err == nil
	})
	past, err := d.History(t.Context(), "things", "bread")
	if err != nil || past[0].Author.Kind != "job" || past[0].Author.Name != "Prices" {
		t.Fatalf("%+v %v", past, err)
	}
}
