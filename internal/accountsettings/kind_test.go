package accountsettings

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kami/plugin"
)

func TestAnAccountIsPersonalUntilItsOwnerSaysBusiness(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings", Filename)
	store, err := Create(path, New("olive", plugin.Settings{}), nil)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, body string) string {
		w := httptest.NewRecorder()
		store.KindHTTP(w, httptest.NewRequest(method, "/v1/settings/account", strings.NewReader(body)))
		return strings.TrimSpace(w.Body.String())
	}
	for _, step := range [][3]string{
		{"GET", "", `{"kind":"personal"}`},
		{"PUT", `{"kind":"business"}`, `{"kind":"business"}`},
		{"PUT", `{"kind":"club"}`, `{"error":"invalid_account_kind"}`},
		{"GET", "", `{"kind":"business"}`},
	} {
		if got := call(step[0], step[1]); got != step[2] {
			t.Errorf("%s %s: %s", step[0], step[1], got)
		}
	}
	if again, err := Open(path, "olive", nil); err != nil || again.Snapshot().Kind != Business {
		t.Error("the kind was not kept", err)
	}
	// An older version, which knows no kinds, can still read a personal account.
	call("PUT", `{"kind":"personal"}`)
	if raw, err := os.ReadFile(path); err != nil || strings.Contains(string(raw), `"kind"`) {
		t.Error(string(raw), err)
	}
}
