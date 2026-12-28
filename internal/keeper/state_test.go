package keeper

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTheStateOutlivesTheServiceAndAFailedChange(t *testing.T) {
	folder := filepath.Join(t.TempDir(), "state")
	store, err := OpenStore(folder)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)
	if err := store.ChangeAccount("alice", func(_ *State, a *Account) error {
		a.Versions = append(a.Versions, Version{ID: "abc", Host: "sha256:1", Made: now})
		a.Step = &Step{From: Factory, To: "abc", Phase: phaseStopping, Started: now, Recipes: []Recipe{{Name: "kami-run", Create: object{"Env": []any{"TOKEN=x"}}}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	refused := errors.New("refused")
	if err := store.ChangeAccount("alice", func(_ *State, a *Account) error { a.Running = "abc"; a.Step = nil; return refused }); !errors.Is(err, refused) {
		t.Fatal(err)
	}
	copied := store.Read()
	copied.Accounts["alice"].Running = "changed outside"
	again, err := OpenStore(folder)
	if err != nil {
		t.Fatal(err)
	}
	for _, state := range []State{store.Read(), again.Read()} {
		a := state.Accounts["alice"]
		if a == nil || a.Running != Factory || a.Kept != Factory || a.Step == nil || a.Step.To != "abc" || a.Step.Recipes[0].Name != "kami-run" {
			t.Fatalf("%+v", a)
		}
	}
	files, err := os.ReadDir(folder)
	if err != nil || len(files) != 1 {
		t.Fatalf("left behind: %v %v", files, err)
	}
	if info, err := files[0].Info(); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("others can read the secrets: %v %v", info.Mode(), err)
	}
	// A damaged file must be seen and not be taken for a new installation.
	if err := os.WriteFile(filepath.Join(folder, "state.json"), []byte(`{"accounts":`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenStore(folder); err == nil {
		t.Fatal("opened a damaged state")
	}
}
