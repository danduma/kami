package keeper

import (
	"testing"
	"time"
)

func TestOnlyAPublishedImageIsLookedUp(t *testing.T) {
	for name, want := range map[string]bool{
		"ghcr.io/kamiagent/kami-host:latest": true, "localhost:5000/kami-host:latest": true, "localhost/kami-host": true,
		// Names from this computer, which could lead to somebody else's images.
		"kami/host:78f068f": false, "kami-host": false, "sha256:abc": false,
		"ghcr.io/kamiagent/kami-host@sha256:abc": false, // The installation wants exactly this one.
	} {
		if got := published(name); got != want {
			t.Errorf("%s: %t", name, got)
		}
	}
}

func TestAKeptReleaseTakesThePlaceOfTheOneBefore(t *testing.T) {
	old := Version{ID: Factory, Title: "Kami 1", Host: "host-1", Controller: "controller-1"}
	fresh := Version{ID: "release-new", Title: "Kami 2", Host: "host-2", Controller: "controller-2", Release: true}
	mine := Version{ID: "mine", Host: "host-1-mine", Before: Factory, Copy: "copy-1"}
	carried := Version{ID: "carried", Host: "host-2-mine", Controller: "controller-2", On: fresh.ID, Before: "mine", Copy: "copy-2"}
	for name, one := range map[string]struct {
		kept, earlier string
		adopts        bool
	}{
		"only the release": {kept: fresh.ID, earlier: Factory, adopts: true}, "with a change on it": {kept: carried.ID, earlier: "mine", adopts: true},
		"a change to the installed one": {kept: "mine", earlier: Factory},
	} {
		t.Run(name, func(t *testing.T) {
			a := &Account{Versions: []Version{mine, fresh, carried}, Running: one.kept, Kept: one.kept, Earlier: one.earlier}
			state := &State{Release: old, Newer: &Newer{ID: fresh.ID}, Accounts: map[string]*Account{"ann": a}}
			adopt(state, a)
			if (state.Adopt != "") != one.adopts || one.adopts && state.Adopt != "host-2" {
				t.Fatalf("adopts %q", state.Adopt)
			}
			if !one.adopts {
				return
			}
			state.moved("release-old", state.Release, time.Unix(1, 0))
			state.Release = Version{ID: Factory, Host: "host-2", Controller: "controller-2"}
			before, known := a.version("release-old")
			if !known || !before.Release || before.Host != "host-1" || before.Controller != "controller-1" || state.Adopt != "" || state.Newer != nil {
				t.Fatalf("%+v %+v", before, state)
			}
			// Whoever goes back from here gets what ran, with data that it can read.
			last := a.last()
			if want := map[string]string{Factory: "release-old", "mine": "mine"}[one.earlier]; last != want {
				t.Fatalf("the last one that worked is %q", last)
			}
			if data := a.copyFor("mine", "release-old"); data != "copy-1" {
				t.Fatalf("its data is %q", data)
			}
			if version, _ := a.version("mine"); state.resolve(version).Controller != "controller-1" {
				t.Fatalf("an older version got a part of the new release: %+v", version)
			}
			adopt(state, a)
			if state.Adopt != "" {
				t.Fatal("it is adopted twice")
			}
		})
	}
}
