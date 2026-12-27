package host

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestTheHostFollowsTheZoneOfTheApp(t *testing.T) {
	t.Setenv("TZ", "")
	path, at := filepath.Join(t.TempDir(), "owner-zone"), time.Date(2031, 3, 10, 14, 0, 0, 0, time.UTC)
	zone := openOwnerZone(path)
	if knownZone() != "" || hostZone() != "UTC" || ownerTime(at) != "14:00, 10 Mar (UTC)" {
		t.Fatalf("zone before any app = %q, %s", knownZone(), ownerTime(at))
	}
	handler := zone.watch(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	ask := func(name string) {
		t.Helper()
		request := httptest.NewRequest(http.MethodGet, "/v1/waiting", nil)
		if name != "" {
			request.Header.Set(clientZoneHeader, name)
		}
		response := httptest.NewRecorder()
		if handler.ServeHTTP(response, request); response.Code != http.StatusNoContent {
			t.Fatalf("%q was answered with %d", name, response.Code)
		}
	}
	ask("Asia/Shanghai")
	ask("Mars/Olympus") // Neither of these changes it.
	ask("")
	if hostZone() != "Asia/Shanghai" || ownerTime(at) != "22:00, 10 Mar" {
		t.Fatalf("zone = %s, %s", hostZone(), ownerTime(at))
	}

	// It is still known after a restart, before an app is opened.
	t.Setenv("TZ", "")
	openOwnerZone(path)
	if hostZone() != "Asia/Shanghai" {
		t.Fatalf("zone after a restart = %s", hostZone())
	}
}
