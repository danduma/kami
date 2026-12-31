package controller

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"kami/internal/config"
)

func TestLongAnswersOfAHostAreCompressedForClientsThatAsk(t *testing.T) {
	long := `{"sessions":["` + strings.Repeat("the same again ", 400) + `"]}`
	host := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/host/stream":
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, long)
		case "/v1/apps/one/builds/two/files/main.js":
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			w.Header().Set("ETag", `"same"`)
			http.ServeContent(w, r, "main.js", time.Time{}, strings.NewReader(long))
		case "/v1/waiting":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{}`)
		default:
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Length", strconv.Itoa(len(long)))
			_, _ = io.WriteString(w, long)
		}
	}))
	defer host.Close()
	manager := New(config.Default(), nil, &memoryStore{records: map[string]Account{"alice": {DesiredState: running, HostID: "host", HostEndpoint: host.URL, HostToken: "token"}}})
	get := func(path, accept string, part ...string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, path, nil)
		request.Header.Set(UserHeader, "alice")
		if accept != "" {
			request.Header.Set("Accept-Encoding", accept)
		}
		for _, bytes := range part {
			request.Header.Set("Range", bytes)
		}
		response := httptest.NewRecorder()
		signedIn(manager).ServeHTTP(response, request)
		return response
	}
	packed := get("/v1/sessions", "br, gzip;q=0.8")
	if packed.Header().Get("Content-Encoding") != "gzip" || packed.Header().Get("Content-Length") != "" || packed.Body.Len() > len(long)/4 {
		t.Fatal(packed.Header(), packed.Body.Len())
	}
	reader, err := gzip.NewReader(packed.Body)
	if err != nil {
		t.Fatal(err)
	}
	if text, err := io.ReadAll(reader); err != nil || string(text) != long {
		t.Fatal(err, len(text))
	}
	file := "/v1/apps/one/builds/two/files/main.js"
	if script := get(file, "gzip"); script.Header().Get("Content-Encoding") != "gzip" || script.Body.Len() > len(long)/4 || script.Header().Get("ETag") != `W/"same"` {
		t.Fatal(script.Header(), script.Body.Len())
	}
	// A part of a file is a part of what the app was built with.
	if part := get(file, "gzip", "bytes=5-9"); part.Code != http.StatusPartialContent || part.Header().Get("Content-Encoding") != "" || part.Body.String() != long[5:10] {
		t.Fatal(part.Code, part.Header(), part.Body.String())
	}
	for path, accept := range map[string]string{"/v1/sessions": "gzip;q=0", "/v1/topics": "", "/v1/host/stream": "gzip", "/v1/waiting": "gzip"} {
		if plain := get(path, accept); plain.Header().Get("Content-Encoding") != "" || plain.Code != http.StatusOK {
			t.Fatal(path, plain.Code, plain.Header())
		}
	}
}
