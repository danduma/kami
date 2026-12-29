package connectors

import (
	"io"
	"net/http"
	"testing"
	"time"

	"kami/harness/clock"
)

// Not even the owner's "look now" asks a service again that wants to be left alone.
func TestASyncLeavesAServiceAloneAsLongAsItAsks(t *testing.T) {
	f := newFixture(t)
	limited, listings := true, 0 // Guarded by the lock of f.web.
	serve := todo(&[]map[string]any{{"id": "1", "content": "Renew passport"}})
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/tasks" {
			serve(w, r)
			return
		}
		if listings++; limited {
			w.Header().Set("Retry-After", "7200")
			w.WriteHeader(429)
			return
		}
		serve(w, r)
	})
	if err := f.store.add(Connection{ID: "t", Service: "todoist", Method: Token, Index: []string{"tasks"}}); err != nil {
		t.Fatal(err)
	}
	if err := f.credentials.Set(t.Context(), reference("t", "token"), "good"); err != nil {
		t.Fatal(err)
	}
	due := map[string]time.Time{}
	if err := f.syncDue(t.Context(), "t", due, true); err == nil {
		t.Fatal("the limit was not reported")
	}
	f.web.mu.Lock()
	limited = false
	f.web.mu.Unlock()
	if err := f.syncDue(t.Context(), "t", due, true); err != nil {
		t.Fatal(err)
	}
	f.web.mu.Lock()
	asked := listings
	f.web.mu.Unlock()
	if asked != 1 {
		t.Fatalf("asked %d times", asked)
	}
	if rest := due["tasks"].Sub(clock.Now()); rest < 119*time.Minute || rest > 2*time.Hour {
		t.Fatal("next look in", rest)
	}
	due[resting("tasks")] = clock.Now().Add(-time.Second)
	if err := f.syncDue(t.Context(), "t", due, true); err != nil {
		t.Fatal(err)
	}
	if rows, err := f.store.indexed("t"); err != nil || len(rows) != 1 || rows[0].Items != 1 || rows[0].Error != "" {
		t.Fatalf("%+v %v", rows, err)
	}
}

// A restart of the Host does not read the whole library of a service again that allows few
// requests. A copy that failed, or another service, is read at once.
func TestARestartRemembersWhenSpotifyWasRead(t *testing.T) {
	f := newFixture(t)
	f.web.set(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{}`) })
	at := clock.Now().Truncate(time.Second)
	for id, service := range map[string]string{"s": "spotify", "t": "todoist"} {
		if err := f.store.add(Connection{ID: id, Service: service, Method: App}); err != nil {
			t.Fatal(err)
		}
		if err := f.store.complete(id, "library", 1, at, true, ""); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.store.complete("s", "top", 1, at, false, "Too many requests"); err != nil {
		t.Fatal(err)
	}
	due := f.known("s")
	if wait := due["library"].Sub(at); len(due) != 1 || wait < 12*time.Hour || wait > 12*time.Hour+time.Minute {
		t.Fatal(due)
	}
	if due := f.known("t"); len(due) != 0 {
		t.Fatal(due)
	}
}
