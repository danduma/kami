package activity

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"math"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Cursor is a place in the list. Entries that come after it are older, or as old with a
// smaller id, so none of the same millisecond is lost between two pages.
type Cursor struct {
	At int64
	ID string
}

// Newest comes before all entries.
var Newest = Cursor{At: math.MaxInt64}

func (c Cursor) String() string { return strconv.FormatInt(c.At, 10) + "~" + c.ID }

func readCursor(text string) (Cursor, error) {
	if text == "" {
		return Newest, nil
	}
	at, id, found := strings.Cut(text, "~")
	n, err := strconv.ParseInt(at, 10, 64)
	if err != nil || !found {
		return Cursor{}, errors.New("invalid cursor")
	}
	return Cursor{n, id}, nil
}

// Holds tells whether an entry comes after the cursor.
func (c Cursor) Holds(at int64, id string) bool { return at < c.At || at == c.At && id < c.ID }

// Within is the cursor's id for a source that keeps its own ids, without the kind: those
// below it, at the same time, come after the cursor.
func (c Cursor) Within(kind string) string {
	if id, own := strings.CutPrefix(c.ID, kind+":"); own {
		return id
	}
	if kind+":" < c.ID {
		return string(unicode.MaxRune) // all of them
	}
	return ""
}

// Newer puts the newest first.
func Newer(a, b Entry) int {
	return cmp.Or(cmp.Compare(b.At, a.At), cmp.Compare(b.ID, a.ID))
}

// Source is one part that knows of things Kami did.
type Source struct {
	Kinds []string
	// Read gives up to limit entries after the cursor, the newest first.
	Read func(ctx context.Context, before Cursor, limit int) ([]Entry, error)
	// Get gives one entry of these kinds with its detail, or ErrNotFound.
	Get func(ctx context.Context, id string) (Entry, error)
}

// List is what the owner sees.
type List struct {
	Sources []Source
	// Place fills in what the chat and the account of an entry are called now.
	Place func(ctx context.Context, entries []Entry)
}

// Page is a part of the list.
type Page struct {
	Entries []Entry  `json:"entries"`
	Next    string   `json:"next,omitempty"`    // for the page after this one
	Missing []string `json:"missing,omitempty"` // kinds that could not be read
}

// Read returns the entries after a cursor. A source that fails leaves the others there.
func (l *List) Read(ctx context.Context, before Cursor, limit int) Page {
	page := Page{Entries: []Entry{}}
	for _, source := range l.Sources {
		// One more than asked for tells whether there is another page.
		found, err := source.Read(ctx, before, limit+1)
		if err != nil {
			slog.Error("read what Kami did", "kinds", source.Kinds, "error", err)
			page.Missing = append(page.Missing, source.Kinds...)
			continue
		}
		page.Entries = append(page.Entries, found...)
	}
	slices.SortFunc(page.Entries, Newer)
	if len(page.Entries) > limit {
		page.Entries = page.Entries[:limit]
		last := page.Entries[limit-1]
		page.Next = Cursor{last.At, last.ID}.String()
	}
	if l.Place != nil {
		l.Place(ctx, page.Entries)
	}
	return page
}

// Get returns one entry with its detail.
func (l *List) Get(ctx context.Context, id string) (Entry, error) {
	kind, _, _ := strings.Cut(id, ":")
	for _, source := range l.Sources {
		if !slices.Contains(source.Kinds, kind) || source.Get == nil {
			continue
		}
		entry, err := source.Get(ctx, id)
		if err != nil {
			return Entry{}, err
		}
		one := []Entry{entry}
		if l.Place != nil {
			l.Place(ctx, one)
		}
		return one[0], nil
	}
	return Entry{}, ErrNotFound
}

const longest = 200 // characters of a sentence

// Sentence is the first sentence of an answer, without the marks of its layout.
func Sentence(text string) string {
	line := ""
	for part := range strings.SplitSeq(text, "\n") {
		part = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(part), "#>*-• \t"))
		if strings.HasPrefix(part, "```") || strings.Trim(part, "|-: ") == "" {
			continue
		}
		line = part
		break
	}
	line = strings.NewReplacer("**", "", "__", "", "`", "").Replace(line)
	for i, r := range line {
		if r != '.' && r != '!' && r != '?' && r != '。' && r != '！' && r != '？' {
			continue
		}
		after, size := utf8.DecodeRuneInString(line[i+utf8.RuneLen(r):])
		// Not in "3.5", and not after the "e.g." or "No." of a few letters.
		if size == 0 || r > unicode.MaxLatin1 || unicode.IsSpace(after) && i > 12 {
			line = line[:i+utf8.RuneLen(r)]
			break
		}
	}
	return Clip(line, longest)
}

// Clip cuts a text at a number of characters.
func Clip(text string, most int) string {
	runes := []rune(strings.TrimSpace(text))
	if len(runes) <= most {
		return string(runes)
	}
	return strings.TrimSpace(string(runes[:most-1])) + "…"
}
