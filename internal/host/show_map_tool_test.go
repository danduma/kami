package host

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"kami/internal/apps"
	"kami/internal/places"
)

// mapInChat is a tool over an invented App and an invented search.
func mapInChat(t *testing.T) (showMapTool, *connected) {
	t.Helper()
	c := newConnected(t)
	manifest, err := os.ReadFile("../../extensions/apps/map/kami.json")
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		answers := map[string]string{
			"Lisbon, Portugal": `[{"lat":"38.72","lon":"-9.14","display_name":"Lisbon, Portugal","boundingbox":["38.69","38.80","-9.23","-9.09"]}]`,
			"Casa Azul":        `[{"lat":"38.7139123","lon":"-9.1334","display_name":"Casa Azul, Alfama, Lisbon"}]`,
			"2 Invented Lane":  `[{"lat":"38.7143","lon":"-9.1412","display_name":"2, Invented Lane, Lisbon"}]`,
		}
		if answer, ok := answers[r.URL.Query().Get("q")]; ok {
			w.Write([]byte(answer))
			return
		}
		w.Write([]byte("[]"))
	}))
	t.Cleanup(server.Close)
	ready := fstest.MapFS{"map/kami.json": {Data: manifest}, "map/page/kami.json": {Data: manifest}, "map/page/index.html": {Data: []byte("<h1>Map</h1>")}}
	return showMapTool{desk: &mapDesk{store: c.store, ready: ready, finder: &places.Finder{Address: server.URL, Pause: -1}}}, c
}

type shownMap struct {
	App struct {
		ID    string   `json:"id"`
		Input mapInput `json:"input"`
	} `json:"app"`
}

func TestPlacesComeOnAMapInTheChat(t *testing.T) {
	tool, c := mapInChat(t)
	before := len(listed(t, c))
	if err := tool.desk.update(t.Context()); err != nil || len(listed(t, c)) != before {
		t.Fatal("the App is there before the first map", err)
	}
	text, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"title":"Stays","near":"Lisbon, Portugal","choose":true,"places":[
		{"name":"Casa Azul","price":"€612","url":"https://example.com/azul","picture":"http://example.com/a.jpg"},
		{"name":"Nowhere Inn"},
		{"name":"River Rooms","lat":38.7069,"lng":-9.1457,"url":"javascript:alert(1)"},
		{"name":"Mixed Up","lat":-9.14,"lng":38.72}],
		"landmarks":[{"name":"Station","address":"2 Invented Lane"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	var shown shownMap
	if err := json.Unmarshal(meta, &shown); err != nil {
		t.Fatal(err)
	}
	in := shown.App.Input
	// The numbers stay those of the answer, also where a place is missing on the map.
	if len(in.Places) != 3 || in.Places[0].Number != 1 || in.Places[1].Number != 3 || !in.Choose || *in.Places[0].Lat != 38.71391 {
		t.Fatalf("%s", meta)
	}
	if in.Places[0].URL == "" || in.Places[0].Picture != "" || in.Places[1].URL != "" {
		t.Fatal("only web addresses are links")
	}
	for _, want := range []string{"with 3 places", "1. Casa Azul: 700 m to Station", "Casa Azul = Casa Azul, Alfama", "Far from Lisbon, Portugal, so check their positions: Mixed Up", "were not found: Nowhere Inn"} {
		if !strings.Contains(text, want) {
			t.Errorf("%q is not in\n%s", want, text)
		}
	}
	app, err := c.store.Get(t.Context(), shown.App.ID)
	if err != nil || !app.Published || app.Title != "Map" {
		t.Fatal(app, err)
	}
	kept, err := c.store.ListRecords(t.Context(), app.ID, "maps", apps.RecordListOptions{})
	if err != nil || len(kept) != 1 || !strings.Contains(string(kept[0].Value), `"title":"Stays"`) {
		t.Fatal("the map is not kept", kept, err)
	}
	if app.Pinned {
		t.Fatal("an empty Map stands above the chats")
	}
	// The next map uses the same App, and one that was deleted comes back when it is needed.
	again := func() string {
		_, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"places":[{"name":"River Rooms","lat":38.7,"lng":-9.1}]}`))
		var shown shownMap
		if err != nil || json.Unmarshal(meta, &shown) != nil {
			t.Fatal(err)
		}
		return shown.App.ID
	}
	if again() != app.ID {
		t.Fatal("a second App")
	}
	if err := c.store.Delete(t.Context(), app.ID); err != nil {
		t.Fatal(err)
	}
	if id := again(); id == app.ID || id == "" {
		t.Fatal(id)
	}
}

func TestAMapWithoutAnyPlaceSaysWhatIsMissing(t *testing.T) {
	tool, c := mapInChat(t)
	before := len(listed(t, c))
	_, _, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"places":[{"name":"Nowhere Inn"}]}`))
	if err == nil || !strings.Contains(err.Error(), "Nowhere Inn") || len(listed(t, c)) != before {
		t.Fatal(err)
	}
	for _, wrong := range []string{`{}`, `{"places":[]}`, `{"places":[{"name":" "}]}`, `{"places":[{"name":"A"}],"zoom":3}`} {
		if tool.Validate(json.RawMessage(wrong)) == nil {
			t.Error("taken:", wrong)
		}
	}
}

func TestALongMapFitsTheWidget(t *testing.T) {
	var in mapInput
	lat, lng := 38.7, -9.1
	for range maxPlaces {
		in.Places = append(in.Places, mapPlace{Name: strings.Repeat("n", 60), Lat: &lat, Lng: &lng, Note: strings.Repeat("t", 160), URL: "https://example.com/" + strings.Repeat("u", 60), Picture: "https://example.com/" + strings.Repeat("p", 200)})
	}
	input, err := fitting(in)
	if err != nil || strings.Contains(string(input), "ppp") || !strings.Contains(string(input), "ttt") {
		t.Fatal(len(input), err)
	}
}
