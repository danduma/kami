package selfchange

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestADamagedListDoesNotStopKami(t *testing.T) {
	path := filepath.Join(t.TempDir(), "changes.json")
	if err := os.WriteFile(path, []byte(`[{"id":"one"`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := openStore(path, func() time.Time { return time.Unix(1800000000, 0) })
	if err != nil || len(s.all()) != 0 {
		t.Fatal(err, s)
	}
	if kept, _ := os.ReadFile(path + ".damaged-20270115T080000Z"); string(kept) != `[{"id":"one"` {
		t.Fatalf("what was damaged is gone: %q", kept)
	}
	if _, err := s.add(Change{Title: "Another"}); err != nil {
		t.Fatal(err)
	}
	if s, err = openStore(path, time.Now); err != nil || len(s.all()) != 1 {
		t.Fatal(err, s)
	}
}
