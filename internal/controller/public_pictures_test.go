package controller

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kami/internal/config"
	"kami/internal/connectors"
	"kami/internal/httpapi"
)

func TestOnlyLentPicturesArePublic(t *testing.T) {
	token := strings.Repeat("a", 26)
	host := httptest.NewServer(httpapi.Authenticate("host-private", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != connectors.Path+"/public/"+token {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = io.WriteString(w, "picture")
	})))
	defer host.Close()
	store := &memoryStore{records: map[string]Account{"alice": {DesiredState: running, HostEndpoint: host.URL, HostToken: "host-private"}}}
	handler := New(config.Default(), nil, store).Handler()
	for path, want := range map[string]int{"alice/" + token: 200, "alice/" + strings.Repeat("b", 26): 404, "bob/" + token: 404, "alice/../" + token: 404, "alice/x": 404} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", connectors.PublicPath+path, nil))
		if w.Code != want || want == 200 && w.Body.String() != "picture" {
			t.Errorf("%s: %d %s", path, w.Code, w.Body)
		}
	}
}
