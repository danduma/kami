package host

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"math"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/clock"
	"kami/internal/apps"
	"kami/internal/places"
)

// mapDesk puts maps into the chats. The App Map draws them; it comes with Kami.
type mapDesk struct {
	store  *apps.Store
	ready  fs.FS
	finder *places.Finder
	mu     sync.Mutex // Installs the App once.
}

const (
	maxPlaces    = 40
	maxLandmarks = 8
	// Places without a position are looked up one a second, and the owner waits for the map.
	findTime = 45 * time.Second
)

func newMapDesk(store *apps.Store) *mapDesk {
	return &mapDesk{store: store, ready: os.DirFS(readyApps), finder: &places.Finder{}}
}

// update brings a newer version of the App once it has been of use.
func (d *mapDesk) update(ctx context.Context) error {
	id, err := d.store.ShippedID(ctx, "map")
	if err != nil || id == "" {
		return err
	}
	_, err = d.app(ctx)
	return err
}

// app gives the ID of the App. The first map installs it, also after the owner deleted it.
func (d *mapDesk) app(ctx context.Context) (string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if err := shipReady(ctx, d.store, d.ready, "map", true); err != nil {
		// An older one still shows a map.
		slog.Error("install the Map App", "error", err)
	}
	id, err := d.store.ShippedID(ctx, "map")
	if err == nil && id == "" {
		err = errors.New("the Map App cannot be installed here. Give the places with links to a map instead")
	}
	return id, err
}

type showMapTool struct{ desk *mapDesk }

func (showMapTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "show_map", Description: "Show places on a map in this conversation: pins with their price, landmarks to judge the distance, and a card for each place to swipe through. " +
		"Use it without being asked whenever you give the user two or more places to choose from or to go to, such as hotels, flats, restaurants, shops, doctors or the stops of a trip. " +
		"Number the places in the order of your answer, so that number 2 in your text is pin 2. Add two or three landmarks that the user knows or cares about, such as the station, the old town or where they have to be. " +
		"Give lat and lng as the source states them, or the address, and Kami looks the place up in OpenStreetMap; never estimate a position. near is the city with its country, and keeps the search there. " +
		"The answer has the distances and what could not be found. Call it once with all places, beside your answer in text, and do not describe the map there: say in one line what the positions mean for the choice.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["places"],"properties":{
"title":{"type":"string","maxLength":80,"description":"What the map shows, such as Stays in Lisbon, 3 to 9 May. In the user's language, like all texts here. Never that it was corrected or updated."},
"near":{"type":"string","maxLength":120,"description":"The city or region with its country, such as Lisbon, Portugal."},
"choose":{"type":"boolean","description":"The user is to pick one of these places: each card then has a button for it, which reaches you as their message."},
"places":{"type":"array","minItems":1,"maxItems":40,"items":{"type":"object","additionalProperties":false,"required":["name"],"properties":{
"name":{"type":"string","maxLength":120},
"lat":{"type":"number"},"lng":{"type":"number"},
"address":{"type":"string","maxLength":200},
"price":{"type":"string","maxLength":16,"description":"Short, for the pin, such as €682. The total for what the user asked for, not per night."},
"note":{"type":"string","maxLength":160,"description":"What decides, in a few words: Old town, pool, free cancellation until 4 May."},
"label":{"type":"string","maxLength":24,"description":"Only where it stands out, such as Best choice, Cheapest or Booked."},
"url":{"type":"string","description":"The page of the offer or the place."},
"picture":{"type":"string","description":"The https address of a photo that a page you read really shows. Leave it out otherwise."}}}},
"landmarks":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["name"],"properties":{
"name":{"type":"string","maxLength":60},"lat":{"type":"number"},"lng":{"type":"number"},"address":{"type":"string","maxLength":200}}}}}}`)}
}

// mapPlace is a place as the tool takes it and as the App gets it.
type mapPlace struct {
	Name    string   `json:"name"`
	Number  int      `json:"number,omitempty"` // Its place in the list, set by the Host.
	Lat     *float64 `json:"lat,omitempty"`
	Lng     *float64 `json:"lng,omitempty"`
	Address string   `json:"address,omitempty"`
	Price   string   `json:"price,omitempty"`
	Note    string   `json:"note,omitempty"`
	Label   string   `json:"label,omitempty"`
	URL     string   `json:"url,omitempty"`
	Picture string   `json:"picture,omitempty"`
}

func (p *mapPlace) point() places.Point {
	if p.Lat == nil || p.Lng == nil {
		return places.Point{}
	}
	return places.Point{Lat: *p.Lat, Lng: *p.Lng}
}

func (p *mapPlace) put(at places.Point) {
	// A meter is enough.
	lat, lng := math.Round(at.Lat*1e5)/1e5, math.Round(at.Lng*1e5)/1e5
	p.Lat, p.Lng = &lat, &lng
}

type mapInput struct {
	Title     string     `json:"title,omitempty"`
	Near      string     `json:"near,omitempty"`
	Choose    bool       `json:"choose,omitempty"`
	Places    []mapPlace `json:"places"`
	Landmarks []mapPlace `json:"landmarks,omitempty"`
}

func readMap(raw json.RawMessage) (mapInput, error) {
	var in mapInput
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(&in); err != nil {
		return in, fmt.Errorf("the map cannot be read: %w", err)
	}
	if d.Decode(new(any)) != io.EOF {
		return in, errors.New("give one map")
	}
	if len(in.Places) == 0 || len(in.Places) > maxPlaces || len(in.Landmarks) > maxLandmarks {
		return in, fmt.Errorf("a map has 1 to %d places and at most %d landmarks", maxPlaces, maxLandmarks)
	}
	for _, list := range [][]mapPlace{in.Places, in.Landmarks} {
		for i := range list {
			p := &list[i]
			if p.Name = strings.TrimSpace(p.Name); p.Name == "" {
				return in, errors.New("every place needs a name")
			}
			p.Number = 0
			p.URL, p.Picture = webAddress(p.URL, "http", "https"), webAddress(p.Picture, "https")
		}
	}
	for i := range in.Places {
		in.Places[i].Number = i + 1
	}
	return in, nil
}

// webAddress is empty for what is no address: a map with one link less is still a map.
func webAddress(text string, schemes ...string) string {
	u, err := url.Parse(strings.TrimSpace(text))
	if err != nil || u.Hostname() == "" || u.User != nil || len(text) > 1000 {
		return ""
	}
	for _, scheme := range schemes {
		if u.Scheme == scheme {
			return u.String()
		}
	}
	return ""
}

func (showMapTool) Validate(raw json.RawMessage) error {
	_, err := readMap(raw)
	return err
}

func (t showMapTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	text, _, err := t.ExecutePresented(ctx, raw)
	return text, err
}

func (t showMapTool) ExecutePresented(ctx context.Context, raw json.RawMessage) (string, json.RawMessage, error) {
	in, err := readMap(raw)
	if err != nil {
		return "", nil, err
	}
	said := t.desk.locate(ctx, &in)
	if err := ctx.Err(); err != nil {
		return "", nil, err
	}
	if len(in.Places) == 0 {
		return "", nil, errors.New("no map was shown.\n" + strings.Join(said, "\n"))
	}
	input, err := fitting(in)
	if err != nil {
		return "", nil, err
	}
	id, err := t.desk.app(ctx)
	if err != nil {
		return "", nil, err
	}
	t.desk.keep(ctx, id, input)
	meta, err := json.Marshal(map[string]any{"app": showAppArguments{ID: id, Input: input}})
	head := fmt.Sprintf("The map is in the chat, with %d places. The user sees names, prices and notes there.", len(in.Places))
	return strings.Join(append([]string{head}, said...), "\n"), meta, err
}

// keep saves a map, so that the App can show it again later. The same map is kept once.
func (d *mapDesk) keep(ctx context.Context, id string, input json.RawMessage) {
	value, err := json.Marshal(map[string]any{"at": clock.Now().UnixMilli(), "input": input})
	if err == nil {
		sum := sha256.Sum256(input)
		_, err = d.store.WriteRecords(ctx, id, []apps.RecordMutation{{ChangeID: uuid.NewString(), Operation: "put", Collection: "maps", ID: "map-" + hex.EncodeToString(sum[:8]), Value: value}})
	}
	if err != nil {
		slog.Error("keep a map", "error", err) // The chat has it all the same.
	}
}

// fitting leaves out first what the map can do without, when it is too long for a widget.
func fitting(in mapInput) (json.RawMessage, error) {
	for _, drop := range []func(*mapPlace){func(*mapPlace) {}, func(p *mapPlace) { p.Picture = "" }, func(p *mapPlace) { p.Address = "" }, func(p *mapPlace) { p.Note = "" }} {
		for i := range in.Places {
			drop(&in.Places[i])
		}
		input, err := json.Marshal(in)
		if err != nil || len(input) <= apps.MaxInputBytes {
			return input, err
		}
	}
	return nil, errors.New("this is too much for one map: give fewer places or shorter texts")
}

// locate gives every place its position, takes out those without one, and says what the
// writer of the answer should know: distances, what was looked up, and what looks wrong.
func (d *mapDesk) locate(ctx context.Context, in *mapInput) []string {
	ctx, cancel := context.WithTimeout(ctx, findTime)
	defer cancel()
	var area *places.Area
	var looked, missing, far []string
	down := ""
	find := func(text string) (places.Found, bool) {
		if text == "" || down != "" {
			return places.Found{}, false
		}
		found, err := d.finder.Find(ctx, text, area)
		if err != nil && !errors.Is(err, places.ErrNotFound) {
			down = err.Error()
		}
		return found, err == nil
	}
	if in.Near != "" {
		if city, ok := find(in.Near); ok {
			around := city.Area.Around()
			area = &around
		}
	}
	place := func(list []mapPlace) []mapPlace {
		there := list[:0]
		for _, p := range list {
			if at := p.point(); at.Valid() {
				p.put(at)
				if area != nil && !area.Has(at) {
					far = append(far, p.Name)
				}
			} else {
				search := p.Name
				if area == nil && p.Address != "" {
					search += ", " + p.Address
				} else if area == nil && in.Near != "" {
					search += ", " + in.Near
				}
				found, ok := find(search)
				if !ok {
					found, ok = find(p.Address)
				}
				if !ok {
					missing = append(missing, p.Name)
					continue
				}
				p.put(found.Point)
				looked = append(looked, p.Name+" = "+found.Name)
			}
			there = append(there, p)
		}
		return there
	}
	in.Places, in.Landmarks = place(in.Places), place(in.Landmarks)

	var said []string
	if len(in.Landmarks) > 0 && len(in.Places) > 0 {
		said = append(said, "In a straight line:")
		for _, p := range in.Places {
			var ways []string
			for _, mark := range in.Landmarks {
				ways = append(ways, distance(p.point().Meters(mark.point()))+" to "+mark.Name)
			}
			said = append(said, fmt.Sprintf("%d. %s: %s", p.Number, p.Name, strings.Join(ways, ", ")))
		}
	}
	if len(looked) > 0 {
		said = append(said, "Looked up by name or address. Check that these are the right ones, and call the tool again with lat and lng if one is not: "+strings.Join(looked, "; ")+".")
	}
	if len(far) > 0 {
		said = append(said, "Far from "+in.Near+", so check their positions: "+strings.Join(far, ", ")+".")
	}
	if len(missing) > 0 {
		why := "were not found"
		if down != "" {
			why = "could not be looked up (" + down + ")"
		}
		said = append(said, "Not on the map, because they "+why+": "+strings.Join(missing, ", ")+". Find their position or full address and call the tool again with all places, or tell the user that they are missing on it.")
	}
	return said
}

func distance(meters float64) string {
	switch {
	case meters < 950:
		return fmt.Sprintf("%.0f m", math.Round(meters/50)*50)
	case meters < 9950:
		return fmt.Sprintf("%.1f km", meters/1000)
	}
	return fmt.Sprintf("%.0f km", meters/1000)
}
