package apps

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"kami/internal/approvals"
)

func twoApps(t *testing.T) (*Store, App, App) {
	t.Helper()
	s, _ := testStore(t)
	budget, err := s.Create(t.Context(), "Budget", "finance")
	if err != nil {
		t.Fatal(err)
	}
	travel, err := s.Create(t.Context(), "Travel Journal", "travel")
	if err != nil {
		t.Fatal(err)
	}
	return s, budget, travel
}

func saveCost(t *testing.T, s *Store, app App, collection, id, value string) {
	t.Helper()
	if _, err := s.WriteRecords(t.Context(), app.ID, []RecordMutation{recordEdit(collection+id+value, "put", collection, id, value)}); err != nil {
		t.Fatal(err)
	}
}

func connect(t *testing.T, s *Store, want LinkRequest) Link {
	t.Helper()
	made, err := s.ConnectApps(t.Context(), want, approvals.Origin{Chat: "main"}, true)
	if err != nil || made.Link == nil || made.Pending {
		t.Fatalf("%+v %v", made, err)
	}
	return *made.Link
}

func TestALinkedAppReadsOnlyWhatItMay(t *testing.T) {
	s, budget, travel := twoApps(t)
	saveCost(t, s, travel, "trips", "lisbon", `{"cost":420}`)
	saveCost(t, s, travel, "diary", "monday", `{"text":"private"}`)
	path := "/v1/apps/" + budget.ID + "/linked/travel/records"
	if got := networkCall(t, s, "GET", path+"/trips", "", 403); !strings.Contains(got, `"app_not_linked"`) {
		t.Fatal(got)
	}

	link := connect(t, s, LinkRequest{App: budget.ID, Name: "travel", Target: "travel journal", Collections: []string{"trips"}})
	if link.Target != travel.ID || link.TargetTitle != "Travel Journal" || link.Write || !link.On {
		t.Fatalf("%+v", link)
	}
	var list struct {
		Source  string
		Records []Record
	}
	if err := json.Unmarshal([]byte(networkCall(t, s, "GET", path+"/trips?orderBy=-cost&where=%7B%22cost%22%3A420%7D", "", 200)), &list); err != nil {
		t.Fatal(err)
	}
	if list.Source != travel.ID || len(list.Records) != 1 || string(list.Records[0].Value) != `{"cost":420}` {
		t.Fatalf("%+v", list)
	}
	networkCall(t, s, "GET", path+"/trips/lisbon", "", 200)
	networkCall(t, s, "GET", path+"/trips/porto", "", 404)
	if got := networkCall(t, s, "GET", path+"/diary", "", 403); !strings.Contains(got, `"app_link_not_shared"`) {
		t.Fatal(got)
	}
	change := `{"changes":[{"changeId":"a","operation":"patch","collection":"trips","id":"lisbon","value":{"cost":500}}]}`
	if got := networkCall(t, s, "POST", path, change, 403); !strings.Contains(got, `"app_link_read_only"`) {
		t.Fatal(got)
	}
	// The link has one direction.
	networkCall(t, s, "GET", "/v1/apps/"+travel.ID+"/linked/travel/records/trips", "", 403)
}

func TestALinkThatMayWriteChangesTheOtherAppButDeletesNothing(t *testing.T) {
	s, budget, travel := twoApps(t)
	saveCost(t, s, travel, "trips", "lisbon", `{"cost":420,"city":"Lisbon"}`)
	connect(t, s, LinkRequest{App: budget.ID, Name: "travel", Target: travel.ID, Collections: []string{"trips"}, Write: true})
	told := recordChanges(s)
	path := "/v1/apps/" + budget.ID + "/linked/travel/records"
	networkCall(t, s, "POST", path, `{"changes":[{"changeId":"a","operation":"patch","collection":"trips","id":"lisbon","value":{"cost":500}}]}`, 200)
	record, err := s.GetRecord(t.Context(), travel.ID, "trips", "lisbon")
	if err != nil || string(record.Value) != `{"city":"Lisbon","cost":500}` {
		t.Fatalf("%s %v", record.Value, err)
	}
	if seen := told(); len(seen) != 1 || !strings.Contains(seen[0], travel.ID) {
		t.Fatalf("the other App was not announced: %v", seen)
	}
	for _, change := range []string{
		`{"changeId":"b","operation":"delete","collection":"trips","id":"lisbon"}`,
		`{"changeId":"c","operation":"put","collection":"diary","id":"x","value":{}}`,
	} {
		networkCall(t, s, "POST", path, `{"changes":[{"changeId":"ok","operation":"put","collection":"trips","id":"new","value":{}},`+change+`]}`, 403)
	}
	if _, err := s.GetRecord(t.Context(), travel.ID, "trips", "new"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("part of a refused batch was saved: %v", err)
	}
}

func TestTheOwnerSwitchesALinkOffAndTakesItAway(t *testing.T) {
	s, budget, travel := twoApps(t)
	saveCost(t, s, travel, "trips", "lisbon", `{"cost":420}`)
	connect(t, s, LinkRequest{App: budget.ID, Name: "travel", Target: travel.ID, Collections: []string{"trips"}})
	read, manage := "/v1/apps/"+budget.ID+"/linked/travel/records/trips", "/v1/apps/"+budget.ID+"/links/travel"
	told := recordChanges(s)
	networkCall(t, s, "PUT", manage, `{"on":false,"write":false}`, 200)
	if got := networkCall(t, s, "GET", read, "", 403); !strings.Contains(got, `"app_link_off"`) {
		t.Fatal(got)
	}
	if len(told()) != 1 {
		t.Fatal("open pages did not hear of it")
	}
	networkCall(t, s, "PUT", manage, `{"on":true,"write":false}`, 200)
	networkCall(t, s, "GET", read, "", 200)

	both, err := s.Links(t.Context(), travel.ID)
	if err != nil || len(both.Uses) != 0 || len(both.UsedBy) != 1 || both.UsedBy[0].AppTitle != "Budget" || !slices.Equal(both.UsedBy[0].Collections, []string{"trips"}) {
		t.Fatalf("%+v %v", both, err)
	}
	networkCall(t, s, "DELETE", manage, "", 200)
	networkCall(t, s, "DELETE", manage, "", 404)
	networkCall(t, s, "GET", read, "", 403)
}

func TestALinkOutlivesTheOtherAppAsAPlainError(t *testing.T) {
	s, budget, travel := twoApps(t)
	connect(t, s, LinkRequest{App: budget.ID, Name: "travel", Target: travel.ID, Collections: []string{"trips"}, Write: true})
	if err := s.Delete(t.Context(), travel.ID); err != nil {
		t.Fatal(err)
	}
	if got := networkCall(t, s, "GET", "/v1/apps/"+budget.ID+"/linked/travel/records/trips", "", 404); !strings.Contains(got, `"linked_app_gone"`) {
		t.Fatal(got)
	}
	links, err := s.Links(t.Context(), budget.ID)
	if err != nil || len(links.Uses) != 1 || !links.Uses[0].Gone || links.Uses[0].TargetTitle != "Travel Journal" {
		t.Fatalf("%+v %v", links, err)
	}
	// Its own links go with an App.
	if err := s.Delete(t.Context(), budget.ID); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := s.db.QueryRow("SELECT count(*) FROM app_links").Scan(&left); err != nil || left != 0 {
		t.Fatalf("%d %v", left, err)
	}
}

func TestAnAppThatAsksByItselfWaitsForTheOwner(t *testing.T) {
	s, budget, travel := twoApps(t)
	desk := newAppDesk(t, s)
	path, body := budget.ID+"/linked/travel/connect", `{"app":"Travel Journal","collections":["trips"]}`
	asked := desk.call("POST", path, body, 200)
	if !asked.Pending || asked.Approval == nil || !strings.Contains(asked.Approval.Title, "Budget") || !strings.Contains(asked.Approval.Title, "Travel Journal") || !strings.Contains(asked.Approval.Detail, "trips") {
		t.Fatalf("%+v", asked)
	}
	if again := desk.call("POST", path, body, 200); again.Approval == nil || again.Approval.ID != asked.Approval.ID {
		t.Fatalf("a second card: %+v", again)
	}
	networkCall(t, s, "GET", "/v1/apps/"+budget.ID+"/linked/travel/records/trips", "", 403)
	desk.answer(*asked.Approval, true, approvals.Done)
	networkCall(t, s, "GET", "/v1/apps/"+budget.ID+"/linked/travel/records/trips", "", 200)
	if made := desk.call("POST", path, body, 200); made.Pending {
		t.Fatal("asked again for what is allowed")
	}
	desk.call("POST", budget.ID+"/linked/x/connect", `{"app":"No such app","collections":["trips"]}`, 404)
	desk.call("POST", budget.ID+"/linked/x/connect", `{"app":"Budget","collections":["trips"]}`, 400)
	desk.call("POST", budget.ID+"/linked/x/connect", `{"app":"`+travel.ID+`","collections":[]}`, 400)
}

func TestAnAppFromTheMarketAlwaysAsks(t *testing.T) {
	s, _, travel := twoApps(t)
	desk := newAppDesk(t, s)
	market := importApp(t, s, `{}`, nil)
	if links, err := s.Links(t.Context(), market.ID); err != nil || len(links.Uses) != 0 {
		t.Fatalf("%+v %v", links, err)
	}
	asked, err := s.ConnectApps(t.Context(), LinkRequest{App: market.ID, Name: "travel", Target: travel.ID, Collections: []string{"trips"}}, approvals.Origin{Chat: "main"}, true)
	if err != nil || !asked.Pending || !strings.Contains(asked.Approval.Detail, "from the market. It could pass on what it reads") {
		t.Fatalf("%+v %v", asked, err)
	}
	desk.answer(*asked.Approval, false, approvals.Refused)
	networkCall(t, s, "GET", "/v1/apps/"+market.ID+"/linked/travel/records/trips", "", 403)
}

func TestAJobUsesALink(t *testing.T) {
	f := newJobFixture(t, runNode)
	budget, _ := f.store.Create(t.Context(), "Budget", "finance")
	travel, _ := f.store.Create(t.Context(), "Travel Journal", "travel")
	saveCost(t, f.store, travel, "trips", "lisbon", `{"cost":420,"city":"Lisbon"}`)
	connect(t, f.store, LinkRequest{App: budget.ID, Name: "travel", Target: travel.ID, Collections: []string{"trips"}, Write: true})
	f.start()
	f.publish(budget.ID, map[string]string{"kami.json": `{"jobs":[{"name":"costs","script":"costs.mjs","everyMinutes":60}]}`, "costs.mjs": `
const trips = kami.linked('travel').collection('trips')
const [trip] = await trips.list({ where: { cost: { gt: 100 } }, orderBy: '-cost' })
await trips.patch(trip.id, { seen: true })
const same = await trips.get('lisbon')
let refused
try { await kami.linked('travel').collection('diary').list() } catch (error) { refused = error.code }
await kami.records.collection('costs').put({ total: same.value.cost, seen: same.value.seen, refused }, 'travel')
`})
	f.until("the job", func() bool {
		record, err := f.store.GetRecord(context.Background(), budget.ID, "costs", "travel")
		if err == nil && string(record.Value) != `{"refused":"app_link_not_shared","seen":true,"total":420}` {
			t.Fatalf("%s", record.Value)
		}
		return err == nil
	})
}
