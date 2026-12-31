// Package places finds where something is, by its name or address, with the search of
// OpenStreetMap, and says how far places are from each other.
package places

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
)

// Point is a position on the earth in degrees.
type Point struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

func (p Point) Valid() bool {
	// 0,0 lies in the sea: it is what a missing position looks like.
	return math.Abs(p.Lat) <= 90 && math.Abs(p.Lng) <= 180 && p != (Point{})
}

// Meters is the straight line between two points.
func (p Point) Meters(q Point) float64 {
	const radius, degree = 6371008.8, math.Pi / 180
	lat, lng := (q.Lat-p.Lat)*degree/2, (q.Lng-p.Lng)*degree/2
	h := math.Sin(lat)*math.Sin(lat) + math.Cos(p.Lat*degree)*math.Cos(q.Lat*degree)*math.Sin(lng)*math.Sin(lng)
	return 2 * radius * math.Asin(math.Min(1, math.Sqrt(h)))
}

// Area is a part of the earth, such as a city.
type Area struct{ South, North, West, East float64 }

// Around is the area with its surroundings: what is said to be near a city is often outside its border.
func (a Area) Around() Area {
	const more = 0.35 // Degrees, some 40 km.
	return Area{a.South - more, a.North + more, a.West - more, a.East + more}
}

func (a Area) Has(p Point) bool {
	return p.Lat >= a.South && p.Lat <= a.North && p.Lng >= a.West && p.Lng <= a.East
}

// Found is one answer of the search.
type Found struct {
	Point
	Name string // Its full name with the address, to see whether it is the right one.
	Area Area
}

var ErrNotFound = errors.New("no such place was found")

// address is the public search. Its rules: one request a second, no bulk use, and keep the answers.
const address = "https://nominatim.openstreetmap.org/search"

const kept = 500 // Answers in memory.

// Finder asks for one place at a time. It is safe for several users at once.
type Finder struct {
	Client  *http.Client  // Nil for one with a time limit.
	Address string        // Empty for the public search.
	Pause   time.Duration // Between two requests. 0 is one second, less than 0 none.

	mu     sync.Mutex
	next   time.Time
	answer map[string]*Found // Nil for what does not exist.
}

// Find looks for a name or an address, only within an area if there is one.
func (f *Finder) Find(ctx context.Context, text string, within *Area) (Found, error) {
	text = strings.Join(strings.Fields(text), " ")
	if text == "" {
		return Found{}, ErrNotFound
	}
	query := url.Values{"q": {text}, "format": {"jsonv2"}, "limit": {"1"}, "accept-language": {"en"}}
	if within != nil {
		number := func(v float64) string { return strconv.FormatFloat(v, 'f', 5, 64) }
		query.Set("viewbox", strings.Join([]string{number(within.West), number(within.North), number(within.East), number(within.South)}, ","))
		query.Set("bounded", "1")
	}
	key := query.Encode()
	f.mu.Lock()
	defer f.mu.Unlock()
	known, asked := f.answer[key]
	if !asked {
		if err := f.wait(ctx); err != nil {
			return Found{}, err
		}
		var err error
		if known, err = f.ask(ctx, key); err != nil {
			return Found{}, err
		}
		if f.answer == nil || len(f.answer) >= kept {
			f.answer = map[string]*Found{}
		}
		f.answer[key] = known
	}
	if known == nil {
		return Found{}, ErrNotFound
	}
	return *known, nil
}

func (f *Finder) wait(ctx context.Context) error {
	pause := f.Pause
	if pause == 0 {
		pause = time.Second
	}
	if left := f.next.Sub(clock.Now()); left > 0 && pause > 0 {
		timer := clock.NewTimer(left)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
		}
	}
	f.next = clock.Now().Add(pause)
	return ctx.Err()
}

func (f *Finder) ask(ctx context.Context, query string) (*Found, error) {
	base, client := f.Address, f.Client
	if base == "" {
		base = address
	}
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"?"+query, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", "Mozilla/5.0 (compatible; Kami; map)")
	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the search for places answered %s", response.Status)
	}
	var rows []struct {
		Lat  string   `json:"lat"`
		Lng  string   `json:"lon"`
		Name string   `json:"display_name"`
		Box  []string `json:"boundingbox"` // South, north, west, east.
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&rows); err != nil {
		return nil, fmt.Errorf("the search for places gave an answer that cannot be read: %w", err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	number := func(text string) float64 { value, _ := strconv.ParseFloat(text, 64); return value }
	found := &Found{Point: Point{number(rows[0].Lat), number(rows[0].Lng)}, Name: rows[0].Name}
	if !found.Valid() {
		return nil, nil
	}
	found.Area = Area{found.Lat, found.Lat, found.Lng, found.Lng}
	if box := rows[0].Box; len(box) == 4 {
		found.Area = Area{number(box[0]), number(box[1]), number(box[2]), number(box[3])}
	}
	return found, nil
}
