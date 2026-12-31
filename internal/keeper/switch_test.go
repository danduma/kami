package keeper

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"testing"
	"time"
)

// computer is a small Docker with one account. Its data can be read only by versions that
// know its format, and a crash can happen before or after any of its actions.
type computer struct {
	running string // the image of the Host that runs, empty if none does
	format  int    // of the data
	notes   int    // how much the owner has written
	copies  map[string][2]int
	held    bool
	// broken images do not answer. An image that converts leaves the data in a newer format.
	broken, converts map[string]bool
	noRoom, silent   bool
	actions, crashAt int
	t                *testing.T
}

type crash struct{}

func (c *computer) act(name string, do func() error) error {
	c.actions++
	if c.actions == c.crashAt {
		panic(crash{})
	}
	err := do()
	c.actions++
	if c.actions == c.crashAt {
		panic(crash{})
	}
	return err
}

func (c *computer) recipes(context.Context, string, Version, Version) ([]Recipe, error) {
	return []Recipe{{Name: "host"}}, nil
}
func (c *computer) room(context.Context, string) error {
	if c.noRoom {
		return errors.New("4 GB are missing")
	}
	return nil
}
func (c *computer) reachable(context.Context, []Recipe) error {
	if c.silent {
		return errors.New("the folder does not answer")
	}
	return nil
}
func (c *computer) hold(string) error {
	return c.act("hold", func() error { c.held = true; return nil })
}
func (c *computer) release(string) error { c.held = false; return nil }
func (c *computer) stop(context.Context, []Recipe) error {
	return c.act("stop", func() error { c.running = ""; return nil })
}
func (c *computer) save(context.Context, string, []Recipe) (string, error) {
	if c.running != "" {
		c.t.Error("the data was copied while a Host could write")
	}
	name := fmt.Sprintf("copy-%d", len(c.copies))
	return name, c.act("save", func() error { c.copies[name] = [2]int{c.format, c.notes}; return nil })
}
func (c *computer) load(_ context.Context, _, name string, recipes []Recipe) ([]Recipe, error) {
	if c.running != "" {
		c.t.Error("the data was replaced while a Host ran")
	}
	c.format, c.notes = -1, -1 // half replaced
	return recipes, c.act("load", func() error { c.format, c.notes = c.copies[name][0], c.copies[name][1]; return nil })
}
func (c *computer) looks(context.Context, []Recipe) error {
	if c.running == "blank" {
		return errors.New("the page is blank")
	}
	return nil
}
func (c *computer) tidy(string, []string) error { return nil }
func (c *computer) start(_ context.Context, _ string, v Version, _ []Recipe) error {
	return c.act("start", func() error {
		c.running = v.Host
		if c.converts[v.Host] && c.format >= 0 {
			c.format = 2
		}
		return nil
	})
}
func (c *computer) ready(context.Context, string, []Recipe) error {
	switch {
	case c.broken[c.running]:
		return errors.New("it ended at once")
	case c.format < 0, c.format == 2 && !c.converts[c.running]:
		return errors.New("it cannot read the data")
	}
	return nil
}

type fixture struct {
	*computer
	folder string
	now    time.Time
}

func (f *fixture) keeper() *Keeper {
	f.t.Helper()
	store, err := OpenStore(f.folder)
	if err != nil {
		f.t.Fatal(err)
	}
	// These crashes stop the program and not the disk, and thousands of forced writes are slow.
	store.write = func(path string, data []byte) error { return os.WriteFile(path, data, 0o600) }
	return &Keeper{store: store, place: f.computer, now: func() time.Time { return f.now }}
}

func newFixture(t *testing.T) *fixture {
	f := &fixture{folder: t.TempDir(), now: time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC),
		computer: &computer{t: t, running: "release", format: 1, notes: 7, copies: map[string][2]int{}, broken: map[string]bool{"broken": true}, converts: map[string]bool{"converting": true, "broken-converting": true}}}
	f.broken["broken-converting"] = true
	if err := f.keeper().store.ChangeAccount("alice", func(s *State, a *Account) error {
		s.Release = Version{ID: Factory, Host: "release", Controller: "controller"}
		for _, name := range []string{"good", "better", "broken", "converting", "broken-converting", "blank"} {
			a.Versions = append(a.Versions, Version{ID: name, Host: name})
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return f
}

// settled is what has to be true whenever nothing is under way.
func (f *fixture) settled(running string, notes int) *Account {
	f.t.Helper()
	a := f.keeper().store.Read().Accounts["alice"]
	image := running
	if running == Factory {
		image = "release"
	}
	if a.Step != nil || a.Running != running || f.running != image || f.held || f.notes != notes || f.ready(context.Background(), "", nil) != nil {
		f.t.Fatalf("want %s with %d notes: account %+v, step %+v, computer %+v", running, notes, a, a.Step, f.computer)
	}
	return a
}

func TestAVersionIsInstalledAndKept(t *testing.T) {
	f := newFixture(t)
	k := f.keeper()
	if err := k.Install(t.Context(), "alice", "good"); err != nil {
		t.Fatal(err)
	}
	if a := f.settled("good", 7); a.Waiting == nil || a.Kept != Factory {
		t.Fatalf("%+v", a)
	}
	if err := k.Install(t.Context(), "alice", "better"); !errors.Is(err, errBusy) {
		t.Fatal("switched while a version waits", err)
	}
	f.now = f.now.Add(keepTime - time.Second)
	if err := k.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := k.Keep("alice", "better"); err == nil {
		t.Fatal("kept a version that does not run")
	}
	if err := k.Keep("alice", "good"); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Hour)
	if err := k.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
	if a := f.settled("good", 7); a.Waiting != nil || a.Kept != "good" {
		t.Fatalf("%+v", a)
	}
}

func TestAFolderThatDoesNotAnswerLeavesKamiRunning(t *testing.T) {
	f := newFixture(t)
	f.silent = true
	if err := f.keeper().Install(t.Context(), "alice", "good"); err == nil {
		t.Fatal("installed without the folder")
	}
	if err := f.keeper().Restore(t.Context(), "alice", "copy-0"); err == nil {
		t.Fatal("restored without the folder")
	}
	f.settled(Factory, 7)
	if f.actions != 0 {
		t.Fatalf("%d things were done to a Kami that has to go on", f.actions)
	}
}

func TestSharedPathsAreThoseOfTheComputer(t *testing.T) {
	got := sharedPaths([]Recipe{{Create: object{"HostConfig": object{
		"Binds":  []any{"/var/run/docker.sock:/var/run/docker.sock", "/Users/ana/kami/.env:/config/deployment.env:ro", "data:/root/harness"},
		"Mounts": []any{object{"Type": "bind", "Source": "/Users/ana/kami/configs/default.yaml"}, object{"Type": "bind", "Source": "/Users/ana/kami/.env"}, object{"Type": "volume", "Source": "doors"}},
	}}}, {Create: object{}}})
	if want := []string{"/Users/ana/kami/.env", "/Users/ana/kami/configs/default.yaml"}; !slices.Equal(got, want) {
		t.Fatalf("%q", got)
	}
}

func TestAVersionThatNobodyKeepsGoesBack(t *testing.T) {
	for version, notes := range map[string]int{
		"good":       9, // what was written since stays
		"converting": 7, // the old version cannot read it, so the copy comes back
	} {
		f := newFixture(t)
		k := f.keeper()
		if err := k.Install(t.Context(), "alice", version); err != nil {
			t.Fatal(err)
		}
		f.notes = 9
		f.now = f.now.Add(keepTime)
		if err := k.Check(t.Context()); err != nil {
			t.Fatal(err)
		}
		f.settled(Factory, notes)
		if version == "converting" && f.copies["copy-1"] != [2]int{2, 9} {
			t.Fatalf("what was written since is gone: %v", f.copies)
		}
	}
}

func TestAVersionThatDoesNotAnswerGoesBackAtOnce(t *testing.T) {
	for _, version := range []string{"broken", "broken-converting", "blank"} {
		f := newFixture(t)
		if err := f.keeper().Install(t.Context(), "alice", version); err == nil {
			t.Fatal("no error")
		}
		f.settled(Factory, 7)
	}
	f := newFixture(t)
	f.noRoom = true
	if err := f.keeper().Install(t.Context(), "alice", "good"); err == nil || f.actions != 0 {
		t.Fatal("something was changed without room for a copy", err, f.actions)
	}
	f.settled(Factory, 7)
}

// crashed says whether the power failed at the given moment.
func crashed(f *fixture, at int, do func() error) (stopped bool) {
	f.actions, f.crashAt = 0, at
	defer func() {
		if problem := recover(); problem != nil {
			if _, planned := problem.(crash); !planned {
				panic(problem)
			}
			stopped = true
			f.running = "" // no container has a restart policy
		}
	}()
	_ = do()
	return false
}

func TestTheOwnerRestoresOlderData(t *testing.T) {
	for name, want := range map[string][2]int{"older": {1, 3}, "of a newer version": {2, 5}} {
		works := want[0] == 1
		for at := 0; ; at++ { // 0 is no crash
			f := newFixture(t)
			f.copies[name] = want
			restore := func() error { return f.keeper().Restore(context.Background(), "alice", name) }
			var err error
			stopped := crashed(f, at, func() error { err = restore(); return err })
			f.crashAt = 0
			if !stopped && (err == nil) != works {
				t.Fatal(name, err)
			}
			// The first may report that the older data did not work. It is dealt with then.
			if err := errors.Join(f.keeper().Check(t.Context()), f.keeper().Check(t.Context())); err != nil && (works || f.keeper().Check(t.Context()) != nil) {
				t.Fatal(name, at, err)
			}
			if a := f.settled(Factory, f.notes); f.notes == 3 && works {
				if f.copies[a.Newer][1] != 7 {
					t.Fatalf("crash %d: the data of before is gone: %+v %v", at, a, f.copies)
				}
			} else if f.notes != 7 || works && !stopped {
				t.Fatalf("%s, crash %d: %d notes", name, at, f.notes)
			}
			if at > 0 && !stopped {
				if at < 8 {
					t.Fatalf("only %d moments were tried", at)
				}
				break
			}
		}
	}
}

// The power can fail at any moment, also while the service is returning, and again in the
// attempt after that. In the end Kami works and nothing that was written is lost.
func TestACrashAtAnyMomentEndsWithAWorkingKami(t *testing.T) {
	for _, version := range []string{"good", "broken", "converting", "broken-converting"} {
		t.Run(version, func(t *testing.T) {
			t.Parallel()
			for first := 1; ; first++ {
				reached := false
				for second := 0; ; second++ { // 0 is no second crash
					f := newFixture(t)
					if reached = crashed(f, first, func() error { return f.keeper().Install(context.Background(), "alice", version) }); !reached {
						break
					}
					again := second > 0 && crashed(f, second, func() error { return f.keeper().Check(context.Background()) })
					f.crashAt = 0
					if err := f.keeper().Check(t.Context()); err != nil {
						t.Fatalf("%s, crash %d and %d: %v", version, first, second, err)
					}
					f.settled(Factory, 7)
					for name, copy := range maps.All(f.copies) {
						if copy[1] != 7 {
							t.Fatalf("%s holds half of the data: %v", name, copy)
						}
					}
					if second > 0 && !again {
						break
					}
				}
				if !reached {
					if first < 8 {
						t.Fatalf("only %d moments were tried", first)
					}
					break
				}
			}
		})
	}
}
