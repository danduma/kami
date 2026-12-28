package keeper

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestOnlyCopiesThatNobodyNeedsAreRemoved(t *testing.T) {
	folder := t.TempDir()
	for _, name := range []string{"2030-1-host", "2030-1-redis", "2030-2-host", "2030-3-host", "2030-3-redis", "2030-4-host", "2030-5-host", "2030-6-host.unfinished"} {
		if err := os.Mkdir(filepath.Join(folder, name), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := prune(folder, []string{"2030-1"}); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(folder)
	if err != nil {
		t.Fatal(err)
	}
	var left []string
	for _, entry := range entries {
		left = append(left, entry.Name())
	}
	if want := []string{"2030-1-host", "2030-1-redis", "2030-4-host", "2030-5-host"}; !slices.Equal(left, want) {
		t.Fatalf("%v instead of %v", left, want)
	}
	if err := prune(filepath.Join(folder, "nobody"), nil); err != nil {
		t.Fatal(err)
	}
}
