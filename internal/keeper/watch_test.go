package keeper

import (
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
	to, safe := s.next(a)
	if to != "good" || safe {
		t.Fatal(to, safe)
	}
	f.notes = 12
	if err := k.fall(t.Context(), "alice", to, "it ended", safe); err != nil {
		t.Fatal(err)
	}
	// The data could not be read by the version before, so the copy from then came back, and
	// what was written since is in a copy of its own.
	if a = f.settled("good", 7); a.Kept != "good" || f.copies["copy-2"][1] != 12 {
		t.Fatalf("%+v %v", a, f.copies)
	}
	if to, safe = s.next(a); to != Factory || !safe {
		t.Fatal(to, safe)
	}
	if err := k.fall(t.Context(), "alice", to, "it ended", safe); err != nil {
		t.Fatal(err)
	}
	f.settled(Factory, 7)
}
