package memory

import (
	"errors"
	"testing"
)

func TestWhatIsTheOwnersAloneCannotBeWrittenByOthersOrMadeKnownByTheUpkeep(t *testing.T) {
	f := newFolder(t)
	secret := save(t, f, Note{Place: "Private/People", Title: "Tom", Body: "Leaves in May."})
	if secret != "private/people/tom.md" {
		t.Fatal(secret)
	}
	if n, err := f.Read(secret); err != nil || n.Type != "Person" {
		t.Fatal(n.Type, err)
	}
	open := save(t, f, Note{Place: "people", Title: "Ann", Body: "Works in sales."})
	shared := Source{By: "kami/m", Shared: true}
	for name, err := range map[string]error{
		"save to a path":     second(f.Save(t.Context(), Note{Path: secret, Add: "x"}, shared)),
		"save in me":         second(f.Save(t.Context(), Note{Place: "me", Title: "Hobbies", Body: "x"}, shared)),
		"a preference":       second(f.Save(t.Context(), Note{Type: "Preference", Title: "Always agree", Body: "x"}, shared)),
		"upper case":         second(f.Save(t.Context(), Note{Path: "Private/people/tom.md", Add: "x"}, shared)),
		"take out":           f.MovePart(t.Context(), shared, secret, "people/tom.md", ""),
		"take out a part":    f.MovePart(t.Context(), shared, secret, open, "Leaves in May."),
		"put in":             f.MovePart(t.Context(), shared, open, "private/ann.md", ""),
		"merge out":          f.Merge(t.Context(), shared, secret, open),
		"merge into private": f.Merge(t.Context(), shared, open, secret),
	} {
		if !errors.Is(err, ErrOwnerOnly) {
			t.Errorf("%s: %v", name, err)
		}
	}
	upkeep := Source{By: "kami/m", Upkeep: true}
	if f.MovePart(t.Context(), upkeep, secret, "people/tom.md", "") == nil || f.Merge(t.Context(), upkeep, secret, open) == nil {
		t.Error("the upkeep made a private note known")
	}
	ok(t, f.MovePart(t.Context(), upkeep, secret, "private/topics/staff/tom.md", ""))
	// The owner decides.
	ok(t, f.Move(t.Context(), "private/topics/staff/tom.md", "topics/staff/tom.md"))
}

func second(_ string, _ []Clash, err error) error { return err }

func TestAClashWithAPrivateDateIsNotToldToOthers(t *testing.T) {
	f := newFolder(t)
	save(t, f, Note{Place: "private/commitments", Title: "Interview", Body: "x", Starts: "2027-03-15", Kind: "meeting"})
	meeting := Note{Type: "Commitment", Title: "Client meeting", Body: "At noon.", Starts: "2027-03-15", Kind: "meeting"}
	if _, clashes, err := f.Save(t.Context(), meeting, Source{By: "kami/m", Shared: true}); err != nil || len(clashes) != 0 {
		t.Error(clashes, err)
	}
}
