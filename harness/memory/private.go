package memory

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"strings"
)

// privateFolder holds what only the owner may know, in the same places as outside it:
// private/people/tom.md is about the person of people/tom.md.
const privateFolder = "private"

// ErrOwnerOnly is given to a conversation with other people. It says the same whether
// there is such a note or not.
var ErrOwnerOnly = errors.New("notes in me/ and private/ are for the user alone, and other people take part here: they can neither be read nor written in this chat")

// ErrExists tells that a note cannot go where another one is.
var ErrExists = errors.New("there is a note already")

func within(name, folder string) bool {
	first, _, _ := strings.Cut(name, "/")
	return strings.EqualFold(first, folder) // The Mac's file system does not tell upper from lower case.
}

// Private reports whether the owner or Kami has marked a note as private.
func Private(name string) bool { return within(name, privateFolder) }

// OwnerOnly reports whether a note stays out of every conversation with other people.
func OwnerOnly(name string) bool { return Private(name) || within(name, "me") }

// CanBePrivate reports whether SetPrivate can move a note. Rules, scheduled tasks and the
// description of a topic are found by their path, and me/ is for the owner anyway.
func CanBePrivate(n Note) bool {
	return !within(n.Path, "me") && !fixed(n.Path) && n.Type != ScheduledTask && path.Base(n.Path) != "preferences.md"
}

// SetPrivate moves a note into the private folder, or back to where it was.
func (f *Folder) SetPrivate(ctx context.Context, name string, private bool) (Note, error) {
	n, err := f.Read(name)
	if err != nil {
		return Note{}, err
	}
	if Private(n.Path) == private {
		return n, nil
	}
	if !CanBePrivate(n) {
		return Note{}, fmt.Errorf("%s cannot be moved", n.Path)
	}
	to := privateFolder + "/" + n.Path
	if !private {
		_, to, _ = strings.Cut(n.Path, "/")
	}
	if _, err := f.Read(to); err == nil {
		return Note{}, ErrExists
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Note{}, err
	}
	if err := f.Move(ctx, n.Path, to); err != nil {
		return Note{}, err
	}
	return f.Read(to)
}

// mayTouch checks the notes that a source changes. Putting notes in order does not make
// a private one known to others.
func (s Source) mayTouch(names ...string) error {
	for _, name := range names {
		if s.Shared && OwnerOnly(name) {
			return ErrOwnerOnly
		}
	}
	if s.Upkeep && len(names) == 2 && Private(names[0]) && !OwnerOnly(names[1]) {
		return fmt.Errorf("%s is private, and only the user decides that others may know it", names[0])
	}
	return nil
}

// Heard is where a part of a note comes from.
type Heard struct {
	Title  string `json:"title,omitempty"`
	Person string `json:"person,omitempty"`
}

// Heard lists the sources of a note that somebody other than the owner has said.
func (n Note) Heard() []Heard {
	var sources []struct{ Title, Person string }
	if node := n.value(keySources); node == nil || node.Decode(&sources) != nil {
		return nil
	}
	var out []Heard
	for _, s := range sources {
		if s.Person != "" {
			out = append(out, Heard{s.Title, s.Person})
		}
	}
	return out
}
