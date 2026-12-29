package keeper

import (
	"errors"
	"testing"
	"time"
)

func TestWhenAVersionCountsAsBroken(t *testing.T) {
	start := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	up, mute, ended, stopped := condition{running: true, answers: true}, condition{running: true}, condition{code: 1}, condition{asked: true, code: 137}
	type look struct {
		after  time.Duration
		found  condition
		again  bool
		broken bool
	}
	for name, looks := range map[string][]look{
		"works":                  {{0, up, false, false}, {time.Hour, up, false, false}},
		"ends often":             {{0, ended, true, false}, {time.Minute, up, false, false}, {2 * time.Minute, ended, true, false}, {9 * time.Minute, ended, false, true}},
		"ends now and then":      {{0, ended, true, false}, {8 * time.Minute, ended, true, false}, {11 * time.Minute, ended, true, false}, {30 * time.Minute, ended, true, false}},
		"stopped by the owner":   {{0, stopped, false, false}, {time.Minute, stopped, false, false}, {2 * time.Minute, stopped, false, false}, {3 * time.Minute, stopped, false, false}},
		"runs without answering": {{0, mute, false, false}, {4 * time.Minute, mute, false, false}, {5 * time.Minute, mute, false, true}},
		"answers again in time":  {{0, mute, false, false}, {4 * time.Minute, up, false, false}, {6 * time.Minute, mute, false, false}, {10 * time.Minute, mute, false, false}},
	} {
		h := &health{}
		for index, l := range looks {
			if again, broken := h.verdict(start.Add(l.after), l.found); again != l.again || (broken != "") != l.broken {
				t.Errorf("%s, look %d: again %t, broken %q", name, index, again, broken)
			}
		}
	}
}

func TestWhatRanStartsAgainWithDocker(t *testing.T) {
	up, ended := condition{running: true, answers: true}, condition{asked: true, code: 0}
	for name, c := range map[string]struct {
		before []condition // what the service saw until the computer went down
		after  []condition
		again  []bool
	}{
		"it ran":                    {[]condition{up}, []condition{ended, up, up}, []bool{true, false, false}},
		"it ran and starts late":    {[]condition{up}, []condition{ended, ended, up}, []bool{true, true, false}},
		"the owner stops it later":  {[]condition{up}, []condition{ended, up, ended, ended}, []bool{true, false, false, false}},
		"the owner had stopped it":  {[]condition{up, ended}, []condition{ended, ended}, []bool{false, false}},
		"nobody has seen it before": {nil, []condition{ended}, []bool{false}},
	} {
		for _, key := range []string{"alice", ""} {
			f := newFixture(t)
			look := func(s *Service, c condition) bool {
				h, err := s.recall(key, &c)
				if err != nil {
					t.Fatal(err)
				}
				again, _ := h.verdict(f.now, c)
				return again
			}
			s := &Service{Keeper: f.keeper(), health: map[string]*health{}}
			for _, seen := range c.before {
				look(s, seen)
			}
			s = &Service{Keeper: f.keeper(), health: map[string]*health{}}
			for index, seen := range c.after {
				if again := look(s, seen); again != c.again[index] {
					t.Errorf("%s, %q, look %d: again %t", name, key, index, again)
				}
			}
		}
	}
}

func TestAKeptVersionThatBreaksGivesWayToTheOneBefore(t *testing.T) {
	f := newFixture(t)
	k := f.keeper()
	for _, version := range []string{"good", "converting"} {
		if err := k.Install(t.Context(), "alice", version); err != nil {
			t.Fatal(err)
		}
		if err := k.Keep("alice", version); err != nil {
			t.Fatal(err)
		}
	}
	s := &Service{Keeper: k}
	a := f.settled("converting", 7)
	to, safe := s.fallback(a)
	if to != "good" || safe {
		t.Fatal(to, safe)
	}
	f.notes = 12
	if err := k.Choose(t.Context(), "alice", to, "it ended", safe); err != nil {
		t.Fatal(err)
	}
	// The data could not be read by the version before, so the copy from then came back, and
	// what was written since is in a copy of its own.
	if a = f.settled("good", 7); a.Kept != "good" || f.copies["copy-2"][1] != 12 {
		t.Fatalf("%+v %v", a, f.copies)
	}
	if to, safe = s.fallback(a); to != Factory || !safe {
		t.Fatal(to, safe)
	}
	if err := k.Choose(t.Context(), "alice", to, "it ended", safe); err != nil {
		t.Fatal(err)
	}
	f.settled(Factory, 7)
}

func TestAStepThatCannotEndWaitsForTheOwner(t *testing.T) {
	f := newFixture(t)
	k := f.keeper()
	for _, version := range []string{"good", "converting"} {
		if err := errors.Join(k.Install(t.Context(), "alice", version), k.Keep("alice", version)); err != nil {
			t.Fatal(err)
		}
		f.notes++
	}
	a := k.store.Read().Accounts["alice"]
	if a.copyFor("converting", "good") != "copy-1" || a.copyFor("converting", Factory) != "copy-0" || a.copyFor("good", "converting") != "copy-0" {
		t.Fatalf("%+v", a.Versions)
	}
	// Nothing starts any more, whatever the version and the data.
	for _, image := range []string{"release", "good"} {
		f.broken[image] = true
	}
	if err := k.Choose(t.Context(), "alice", "good", "it ended", false); err == nil {
		t.Fatal("no error")
	}
	for range triesAllowed + 2 {
		_ = k.Check(t.Context())
	}
	a = k.store.Read().Accounts["alice"]
	if !a.Step.stuck() || a.Step.Tries != triesAllowed || a.Events[len(a.Events)-1].Kind != "failed" {
		t.Fatalf("%+v %+v", a.Step, a.Events)
	}
	tried := f.actions
	if err := k.Check(t.Context()); err != nil || f.actions != tried {
		t.Fatal("it goes on trying", err)
	}
	// The owner tries the factory version, which works again.
	delete(f.broken, "release")
	if err := k.Choose(t.Context(), "alice", Factory, "you chose it", true); err != nil {
		t.Fatal(err)
	}
	if a = f.settled(Factory, 7); f.copies[a.Newer] != [2]int{2, 9} {
		t.Fatalf("the newest data is gone: %+v %v", a, f.copies)
	}
}
