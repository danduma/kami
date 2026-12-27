//go:build sim

package connectors

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/authorization"
	"kami/internal/credentials"
)

// Kami would tell the owner to sign in again, and no owner of a simulation can.
func TestAnAccountThatIsOnlyACopySendsKamiToItsSearch(t *testing.T) {
	dir := t.TempDir()
	secrets, err := credentials.Open(filepath.Join(dir, "credentials.yaml"), credentials.Options{})
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(context.Background(), Options{Path: filepath.Join(dir, "connectors.sqlite"), Credentials: secrets, Authorization: authorization.New(secrets), Changed: func() {}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close(); _ = secrets.Close() })
	if _, err := s.AddSimulated(SimulatedAccount{Owner: "anna@example.com"}); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{"connection": "google", "method": "GET", "url": "https://gmail.googleapis.com/gmail/v1/users/me/messages"})
	for _, tool := range s.Tools(Scope{All: true}) {
		if tool.Spec().Name == "connected_api" {
			if _, err := tool.Execute(t.Context(), raw); err == nil || !strings.Contains(err.Error(), "use connected_search") {
				t.Fatal(err)
			}
			return
		}
	}
	t.Fatal("no connected_api")
}
