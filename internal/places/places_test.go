package places

import (
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDistances(t *testing.T) {
	paris, london := Point{48.8566, 2.3522}, Point{51.5074, -0.1278}
	if km := paris.Meters(london) / 1000; math.Abs(km-343.5) > 1 {
		t.Fatal(km)
	}
	if (Point{}).Valid() || (Point{91, 0}).Valid() || !paris.Valid() {
		t.Fatal("positions")
	}
}

func TestAPlaceIsFoundWithinItsAreaAndAskedForOnce(t *testing.T) {
	asked := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		query := r.URL.Query()
		switch {
		case r.Header.Get("User-Agent") == "":
			t.Error("the search wants to know who asks")
		case query.Get("q") == "Lisbon":
			w.Write([]byte(`[{"lat":"38.7","lon":"-9.1","display_name":"Lisbon, Portugal","boundingbox":["38.6","38.8","-9.2","-9.0"]}]`))
		case query.Get("q") == "Hotel Invented" && query.Get("bounded") == "1" && query.Get("viewbox") == "-9.55000,39.15000,-8.65000,38.25000":
			w.Write([]byte(`[{"lat":"38.71","lon":"-9.14","display_name":"Hotel Invented, Lisbon"}]`))
		case query.Get("q") == "busy":
			w.WriteHeader(http.StatusTooManyRequests)
		default:
			w.Write([]byte(`[]`))
		}
	}))
	defer server.Close()
	finder := &Finder{Address: server.URL, Pause: -1}
	city, err := finder.Find(t.Context(), " Lisbon ", nil)
	if err != nil || city.Area != (Area{38.6, 38.8, -9.2, -9.0}) {
		t.Fatal(city, err)
	}
	around := city.Area.Around()
	for range 2 {
		if hotel, err := finder.Find(t.Context(), "Hotel  Invented", &around); err != nil || hotel.Point != (Point{38.71, -9.14}) || !around.Has(hotel.Point) {
			t.Fatal(hotel, err)
		}
		if _, err := finder.Find(t.Context(), "Nowhere", &around); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
	}
	if asked != 3 {
		t.Fatal("asked", asked, "times")
	}
	// A search that is down is not an answer, so the next one asks again.
	if _, err := finder.Find(t.Context(), "busy", nil); err == nil || errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
}
