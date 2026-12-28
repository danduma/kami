package connectors

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"kami/harness/memory"
)

// longestLook is how far apart the two ends of a look into the calendar can be.
const longestLook = 32 * 24 * time.Hour

// Entry is a calendar entry as the owner's apps show it. Of a whole day only the date
// counts, and Ends is then the day after the last.
type Entry struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Starts   string `json:"starts"`
	Ends     string `json:"ends,omitempty"`
	WholeDay bool   `json:"wholeDay,omitempty"`
	Free     bool   `json:"free,omitempty"`
}

// Entries lists what the synced calendars have between two times, in the owner's zone.
func (s *Service) Entries(ctx context.Context, from, to time.Time) ([]Entry, error) {
	events, err := s.Calendar(Scope{All: true})(ctx, from, to)
	if err != nil {
		return nil, err
	}
	out := []Entry{}
	seen := map[string]bool{}
	for _, event := range events {
		if !within(event, from, to) {
			continue
		}
		entry := Entry{ID: event.Item, Title: event.Title, WholeDay: event.WholeDay, Free: event.Free}
		layout := time.RFC3339
		if event.WholeDay {
			layout = time.DateOnly
		}
		entry.Starts = event.Starts.Format(layout)
		if !event.Ends.IsZero() {
			entry.Ends = event.Ends.Format(layout)
		}
		// The same meeting can be in the calendars of two accounts.
		key := entry.Title + "\n" + entry.Starts + "\n" + entry.Ends
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, entry)
	}
	return out, nil
}

// within leaves out what the store gives beyond the two times.
func within(event memory.Event, from, to time.Time) bool {
	starts, ends := event.Starts, event.Ends
	if event.WholeDay {
		starts = midnight(starts, from.Location())
		if ends.IsZero() {
			ends = starts.AddDate(0, 0, 1)
		} else {
			ends = midnight(ends, from.Location())
		}
	}
	if ends.Before(starts) || ends.Equal(starts) {
		return !starts.Before(from) && starts.Before(to)
	}
	return starts.Before(to) && ends.After(from)
}

func midnight(day time.Time, zone *time.Location) time.Time {
	year, month, date := day.UTC().Date()
	return time.Date(year, month, date, 0, 0, 0, 0, zone)
}

func (s *Service) handleEntries(mux *http.ServeMux) {
	mux.HandleFunc("GET "+Path+"/calendar", func(w http.ResponseWriter, r *http.Request) {
		// The times carry the offset of the owner's device, which says what a whole day is there.
		from, err := time.Parse(time.RFC3339, r.URL.Query().Get("from"))
		to, second := time.Parse(time.RFC3339, r.URL.Query().Get("to"))
		if err != nil || second != nil || !to.After(from) || to.Sub(from) > longestLook {
			respond(w, 0, nil, fmt.Errorf("%w: from and to are times at most 32 days apart", ErrInvalid))
			return
		}
		entries, err := s.Entries(r.Context(), from, to)
		respond(w, 200, map[string]any{"entries": entries}, err)
	})
}
