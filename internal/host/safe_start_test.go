package host

import (
	"context"
	"path/filepath"
	"testing"

	"kami/extensions/catalog"
	"kami/plugin"
)

func TestASafeStartLastsUntilTheOwnerEndsIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "storages", "safe-start")
	open := func(asked bool) *safeStart {
		t.Helper()
		s, err := openSafeStart(path, asked)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	if open(false).resting() || !open(true).resting() || !open(true).resting() || !open(false).resting() {
		t.Fatal("it must begin when asked for, and last over an ordinary start")
	}
	s, resumed := open(false), 0
	s.onEnd(func(context.Context) error { resumed++; return nil })
	for range 2 {
		if err := s.end(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if resumed != 1 || s.resting() || open(false).resting() {
		t.Fatal("it did not end once and for all", resumed)
	}
}

func TestNoPluginIsOnDuringASafeStart(t *testing.T) {
	safe, err := openSafeStart(filepath.Join(t.TempDir(), "safe-start"), true)
	if err != nil {
		t.Fatal(err)
	}
	m := &hostPluginSettings{entries: []catalog.Entry{{CatalogEntry: plugin.CatalogEntry{ID: "mail", Package: "@fixture/mail", Version: "1.0.0"}}}, safe: safe}
	settings := plugin.Settings{Packages: map[string]plugin.PackageSelection{"@fixture/mail": {CatalogID: "mail", Enabled: true}}}
	for _, on := range []bool{false, true} {
		resolved, err := m.resolvePlugins(t.Context(), settings)
		if err != nil || len(resolved.Instances) != 1 || resolved.Instances[0].Enabled != on {
			t.Fatal(resolved, err)
		}
		if err := safe.end(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
}
