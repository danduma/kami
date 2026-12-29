// Package themes keeps the looks that a chat can have. A theme is a folder with a theme.json
// and a picture. Some come with Kami; the owner's are in a folder where Kami and its agents
// can work too, so nothing in there is trusted to be right.
package themes

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"io"
	"io/fs"
	"log/slog"
	"maps"
	"math"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/text/unicode/norm"

	"kami/harness/attachments"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

//go:embed shipped
var shippedFiles embed.FS

const (
	// Standard is the look without a theme. A chat has it by choice, also in a topic with a theme.
	Standard = "standard"

	Cover = "cover" // The picture fills the chat.
	Tile  = "tile"  // Lines on a clear ground, which repeat and take the color of the theme.

	maxName    = 60
	maxPicture = 12 << 20
	maxFile    = 16 << 10
)

var (
	ErrNotFound = errors.New("theme_not_found")
	// ErrInvalid is the start of every message that says what is wrong with a theme.
	ErrInvalid = errors.New("invalid theme")

	colors = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	types  = map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
)

// file is theme.json.
type file struct {
	Name        string `json:"name"`
	Color       string `json:"color"`
	Picture     string `json:"picture"`
	DarkPicture string `json:"darkPicture,omitempty"`
	Fit         string `json:"fit"`
	Place       int    `json:"place,omitempty"` // Of one that came with Kami, in the list.
}

// Theme is what a client needs to draw one.
type Theme struct {
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	Color       string `json:"color"`
	Fit         string `json:"fit"`
	Picture     string `json:"picture"` // Its address here, another one when the picture changes.
	DarkPicture string `json:"darkPicture,omitempty"`
	Own         bool   `json:"own,omitempty"` // Made by the owner or for them, so it can be deleted.

	place int
}

// Choice is the look of one chat. A color of its own takes the place of that of the theme.
type Choice struct {
	Theme string `json:"theme"`
	Color string `json:"color,omitempty"`
}

// View is everything that a client shows.
type View struct {
	Themes []Theme `json:"themes"`
	// Chats has the choices by chat. A chat in a topic without one has the look of the topic's
	// lasting chat. It can name chats and themes that are gone.
	Chats map[string]Choice `json:"chats"`
}

type Store struct {
	// Changed hears of every change. May be nil; set it before the first use.
	Changed func()

	folder string
	state  string
	mu     sync.Mutex
}

// New keeps the owner's themes in folder and the choices in the file state.
func New(folder, state string) *Store { return &Store{folder: folder, state: state} }

// Folder is where the owner's themes are.
func (s *Store) Folder() string { return s.folder }

var shipped = sync.OnceValue(func() []Theme {
	files, err := fs.Sub(shippedFiles, "shipped")
	if err != nil {
		panic(err)
	}
	found, problems := read(files, false)
	if len(problems) > 0 {
		panic(errors.Join(problems...))
	}
	slices.SortFunc(found, func(a, b Theme) int { return a.place - b.place })
	return found
})

// read gives the themes in a folder, and what is wrong with those that it leaves out.
func read(files fs.FS, own bool) (found []Theme, problems []error) {
	entries, err := fs.ReadDir(files, ".")
	if err != nil {
		return nil, []error{err}
	}
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		theme, err := readOne(files, entry.Name(), own)
		if err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", entry.Name(), err))
			continue
		}
		found = append(found, theme)
	}
	return found, problems
}

func readOne(files fs.FS, slug string, own bool) (Theme, error) {
	saved, err := readFile(files, slug)
	if err != nil {
		return Theme{}, err
	}
	theme := Theme{Slug: slug, Name: saved.Name, Color: strings.ToLower(saved.Color), Fit: saved.Fit, Own: own, place: saved.Place}
	if theme.Picture, err = address(files, slug, "light", saved.Picture); err != nil {
		return Theme{}, err
	}
	if saved.DarkPicture != "" {
		if theme.DarkPicture, err = address(files, slug, "dark", saved.DarkPicture); err != nil {
			return Theme{}, err
		}
	}
	return theme, nil
}

func readFile(files fs.FS, slug string) (file, error) {
	data, err := contents(files, path.Join(slug, "theme.json"), maxFile)
	if err != nil {
		return file{}, err
	}
	var saved file
	if err := json.Unmarshal(data, &saved); err != nil {
		return file{}, fmt.Errorf("%w: theme.json: %v", ErrInvalid, err)
	}
	saved.Name = strings.TrimSpace(saved.Name)
	if saved.Fit == "" {
		saved.Fit = Cover
	}
	switch {
	case saved.Name == "" || utf8.RuneCountInString(saved.Name) > maxName:
		return file{}, fmt.Errorf("%w: name needs 1 to %d characters", ErrInvalid, maxName)
	case !colors.MatchString(saved.Color):
		return file{}, fmt.Errorf("%w: color must look like #2b93a0", ErrInvalid)
	case saved.Fit != Cover && saved.Fit != Tile:
		return file{}, fmt.Errorf("%w: fit must be cover or tile", ErrInvalid)
	}
	for _, name := range []string{saved.Picture, saved.DarkPicture} {
		if name != "" && (path.Base(name) != name || types[strings.ToLower(path.Ext(name))] == "") || name == "" && saved.Picture == "" {
			return file{}, fmt.Errorf("%w: a picture must be the name of a JPEG, PNG or WebP file beside theme.json", ErrInvalid)
		}
	}
	return saved, nil
}

// regular gives a file only if it is one: a pipe would hold up the Host.
func regular(files fs.FS, name string) (fs.FileInfo, error) {
	info, err := fs.Stat(files, name)
	if err == nil && !info.Mode().IsRegular() {
		err = fmt.Errorf("%w: %s is not a file", ErrInvalid, name)
	}
	return info, err
}

func contents(files fs.FS, name string, most int64) ([]byte, error) {
	if _, err := regular(files, name); err != nil {
		return nil, err
	}
	opened, err := files.Open(name)
	if err != nil {
		return nil, err
	}
	defer opened.Close()
	data, err := io.ReadAll(io.LimitReader(opened, most+1))
	if err == nil && int64(len(data)) > most {
		err = fmt.Errorf("%w: %s is too large", ErrInvalid, name)
	}
	return data, err
}

func address(files fs.FS, slug, mode, name string) (string, error) {
	info, err := regular(files, path.Join(slug, name))
	if err != nil {
		return "", err
	}
	version := fmt.Sprint(name, info.Size(), info.ModTime().UnixNano())
	if info.ModTime().IsZero() { // It came with Kami, and has no time.
		data, err := fs.ReadFile(files, path.Join(slug, name))
		if err != nil {
			return "", err
		}
		version = string(data)
	}
	sum := sha256.Sum256([]byte(version))
	return Path + "/" + escaped(slug) + "/" + mode + "?v=" + hex.EncodeToString(sum[:6]), nil
}

// own opens the folder of the owner's themes. Links in it lead nowhere else.
func (s *Store) own() (*os.Root, error) {
	if err := durablefs.EnsureDirectory(s.folder); err != nil {
		return nil, err
	}
	return os.OpenRoot(s.folder)
}

// List has the owner's themes first, then those that came with Kami, and what is wrong with
// folders that are left out.
func (s *Store) List() (found []Theme, problems []error, err error) {
	root, err := s.own()
	if err != nil {
		return nil, nil, err
	}
	defer root.Close()
	found, problems = read(root.FS(), true)
	found = slices.DeleteFunc(found, func(theme Theme) bool {
		taken := reserved(theme.Slug)
		if taken {
			problems = append(problems, fmt.Errorf("%s: %w: a theme of Kami has this folder name", theme.Slug, ErrInvalid))
		}
		return taken
	})
	slices.SortFunc(found, func(a, b Theme) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	return append(found, shipped()...), problems, nil
}

func reserved(slug string) bool {
	return slug == Standard || slug == chatsPart || slices.ContainsFunc(shipped(), func(theme Theme) bool { return theme.Slug == slug })
}

func (s *Store) View() (View, error) {
	found, problems, err := s.List()
	if err != nil {
		return View{}, err
	}
	for _, problem := range problems {
		slog.Warn("chat theme left out", "error", problem)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	chats, err := s.choices()
	return View{Themes: found, Chats: chats}, err
}

func (s *Store) choices() (map[string]Choice, error) {
	data, err := os.ReadFile(s.state)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]Choice{}, nil
	}
	if err != nil {
		return nil, err
	}
	var saved View
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, fmt.Errorf("read the themes of the chats: %w", err)
	}
	if saved.Chats == nil {
		saved.Chats = map[string]Choice{}
	}
	return saved.Chats, nil
}

func (s *Store) change(edit func(map[string]Choice)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	chats, err := s.choices()
	if err != nil {
		return err
	}
	before := maps.Clone(chats)
	edit(chats)
	if maps.Equal(before, chats) {
		return nil
	}
	data, err := json.MarshalIndent(map[string]any{"chats": chats}, "", "  ")
	if err != nil {
		return err
	}
	return errors.Join(durablefs.EnsureDirectory(filepath.Dir(s.state)), localstate.WritePrivate(s.state, append(data, '\n')))
}

func (s *Store) changed() {
	if s.Changed != nil {
		s.Changed()
	}
}

// Choose gives a chat its look. An empty choice takes it back, so that a chat in a topic
// follows its topic again. A color alone is a plain ground in that color.
func (s *Store) Choose(chat string, choice Choice) error {
	if uuid.Validate(chat) != nil {
		return fmt.Errorf("%w: unknown chat", ErrInvalid)
	}
	if choice.Color = strings.ToLower(choice.Color); choice.Color != "" && !colors.MatchString(choice.Color) {
		return fmt.Errorf("%w: color must look like #2b93a0", ErrInvalid)
	}
	if choice.Theme == Standard {
		choice.Color = ""
	} else if choice.Theme != "" {
		if _, err := s.Get(choice.Theme); err != nil {
			return err
		}
	}
	err := s.change(func(chats map[string]Choice) {
		if choice == (Choice{}) {
			delete(chats, chat)
		} else {
			chats[chat] = choice
		}
	})
	if err == nil {
		s.changed()
	}
	return err
}

func (s *Store) Get(slug string) (Theme, error) {
	found, _, err := s.List()
	if err != nil {
		return Theme{}, err
	}
	if at := slices.IndexFunc(found, func(theme Theme) bool { return theme.Slug == slug }); at >= 0 {
		return found[at], nil
	}
	return Theme{}, fmt.Errorf("%w: %q", ErrNotFound, slug)
}

// Draft is a theme to save. Without a color it gets the main one of its picture.
type Draft struct {
	Name, Color, Fit string
	Picture, Dark    []byte
	// Replace is the slug of an own theme that this is a new version of.
	Replace string
}

// Save puts a theme into the owner's folder. It is there as a whole or not at all.
func (s *Store) Save(draft Draft) (Theme, error) {
	saved := file{Name: strings.Join(strings.Fields(draft.Name), " "), Color: strings.ToLower(draft.Color), Fit: draft.Fit}
	if saved.Fit == "" {
		saved.Fit = Cover
	}
	if saved.Name == "" || utf8.RuneCountInString(saved.Name) > maxName {
		return Theme{}, fmt.Errorf("%w: name needs 1 to %d characters", ErrInvalid, maxName)
	}
	pictures := map[string][]byte{}
	for _, part := range []struct {
		name string
		data []byte
		file *string
	}{{"light", draft.Picture, &saved.Picture}, {"dark", draft.Dark, &saved.DarkPicture}} {
		if part.data == nil && part.name == "dark" {
			continue
		}
		data, mime, err := attachments.NormalizeImage(part.data)
		if err != nil {
			return Theme{}, fmt.Errorf("%w: the %s picture cannot be used: %v", ErrInvalid, part.name, err)
		}
		if mime == "image/gif" {
			return Theme{}, fmt.Errorf("%w: a picture must be JPEG, PNG or WebP", ErrInvalid)
		}
		if saved.Fit == Tile || part.name == "light" && saved.Color == "" {
			decoded, _, err := image.Decode(bytes.NewReader(data))
			if err != nil {
				return Theme{}, fmt.Errorf("%w: the %s picture cannot be read: %v", ErrInvalid, part.name, err)
			}
			if saved.Fit == Tile && !clearGround(decoded) {
				return Theme{}, fmt.Errorf("%w: a tile needs lines on a transparent ground, because only the lines show; save it as PNG or WebP with transparency, or use fit cover", ErrInvalid)
			}
			if saved.Color == "" {
				saved.Color = mainColor(decoded)
			}
		}
		*part.file = part.name + "." + strings.TrimPrefix(mime, "image/")
		pictures[*part.file] = data
	}
	if !colors.MatchString(saved.Color) || saved.Fit != Cover && saved.Fit != Tile {
		return Theme{}, fmt.Errorf("%w: color must look like #2b93a0, and fit be cover or tile", ErrInvalid)
	}
	text, err := json.MarshalIndent(saved, "", "  ")
	if err != nil {
		return Theme{}, err
	}
	pictures["theme.json"] = append(text, '\n')

	s.mu.Lock()
	slug, err := s.publish(saved.Name, draft.Replace, pictures)
	s.mu.Unlock()
	if err != nil {
		return Theme{}, err
	}
	slog.Info("theme.saved", "theme", slug)
	s.changed()
	return s.Get(slug)
}

func (s *Store) publish(name, replace string, files map[string][]byte) (string, error) {
	root, err := s.own()
	if err != nil {
		return "", err
	}
	defer root.Close()
	slug := replace
	if replace == "" {
		base := slugOf(name)
		slug = base
		for n := 2; ; n++ {
			if _, err := root.Lstat(slug); errors.Is(err, os.ErrNotExist) && !reserved(slug) {
				break
			} else if err != nil && !errors.Is(err, os.ErrNotExist) {
				return "", err
			}
			slug = fmt.Sprintf("%s-%d", base, n)
		}
	} else if err := isOwn(root, replace); err != nil {
		return "", err
	}
	stage, old := ".new-"+uuid.NewString(), ".old-"+uuid.NewString()
	if err := root.Mkdir(stage, 0o700); err != nil {
		return "", err
	}
	defer func() { _ = root.RemoveAll(stage) }()
	for name, data := range files {
		if err := root.WriteFile(path.Join(stage, name), data, 0o600); err != nil {
			return "", err
		}
	}
	if replace != "" {
		if err := root.Rename(slug, old); err != nil {
			return "", err
		}
	}
	if err := root.Rename(stage, slug); err != nil {
		if replace != "" {
			err = errors.Join(err, root.Rename(old, slug))
		}
		return "", err
	}
	if replace != "" {
		_ = root.RemoveAll(old)
	}
	return slug, durablefs.SyncDirectory(s.folder)
}

func isOwn(root *os.Root, slug string) error {
	if slug == "" || slug != path.Base(slug) || strings.HasPrefix(slug, ".") || reserved(slug) {
		return fmt.Errorf("%w: %q is not one of the owner's themes", ErrNotFound, slug)
	}
	info, err := root.Lstat(slug)
	if errors.Is(err, os.ErrNotExist) || err == nil && !info.IsDir() {
		return fmt.Errorf("%w: %q is not one of the owner's themes", ErrNotFound, slug)
	}
	return err
}

// Remove deletes one of the owner's themes. Chats that had it get the standard look.
func (s *Store) Remove(slug string) error {
	root, err := s.own()
	if err != nil {
		return err
	}
	defer root.Close()
	if err := isOwn(root, slug); err != nil {
		return err
	}
	if err := root.RemoveAll(slug); err != nil {
		return err
	}
	slog.Info("theme.removed", "theme", slug)
	err = s.change(func(chats map[string]Choice) {
		maps.DeleteFunc(chats, func(_ string, choice Choice) bool { return choice.Theme == slug })
	})
	s.changed()
	return err
}

// picture reads the picture for a mode, "light" or "dark".
func (s *Store) picture(slug, mode string) (data []byte, mime string, err error) {
	var files fs.FS
	if reserved(slug) {
		if files, err = fs.Sub(shippedFiles, "shipped"); err != nil {
			return nil, "", err
		}
	} else {
		root, err := s.own()
		if err != nil {
			return nil, "", err
		}
		defer root.Close()
		if err := isOwn(root, slug); err != nil {
			return nil, "", err
		}
		files = root.FS()
	}
	saved, err := readFile(files, slug)
	if err != nil {
		return nil, "", err
	}
	name := saved.Picture
	if mode == "dark" {
		name = saved.DarkPicture
	}
	if name == "" {
		return nil, "", ErrNotFound
	}
	data, err = contents(files, path.Join(slug, name), maxPicture)
	return data, types[strings.ToLower(path.Ext(name))], err
}

func slugOf(name string) string {
	var out strings.Builder
	for _, r := range norm.NFC.String(strings.ToLower(name)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsMark(r) {
			out.WriteRune(r)
		} else if text := out.String(); text != "" && !strings.HasSuffix(text, "-") {
			out.WriteByte('-')
		}
	}
	return cmp.Or(strings.Trim(out.String(), "-"), "theme")
}

// sample visits about 10,000 points of a picture.
func sample(picture image.Image, visit func(r, g, b, a float64)) {
	bounds := picture.Bounds()
	step := max(1, int(math.Sqrt(float64(bounds.Dx())*float64(bounds.Dy())/10_000)))
	for y := bounds.Min.Y; y < bounds.Max.Y; y += step {
		for x := bounds.Min.X; x < bounds.Max.X; x += step {
			r, g, b, a := picture.At(x, y).RGBA()
			visit(float64(r)/0xffff, float64(g)/0xffff, float64(b)/0xffff, float64(a)/0xffff)
		}
	}
}

// clearGround tells whether at least a third of a picture is transparent, and something is not.
func clearGround(picture image.Image) bool {
	var all, clear, drawn float64
	sample(picture, func(_, _, _, a float64) {
		all++
		if a < .1 {
			clear++
		} else if a > .3 {
			drawn++
		}
	})
	return clear >= all/3 && drawn > 0
}

// mainColor is the average of the hue that a picture has most of. Strong colors count more,
// so that a sunset over grey water is orange.
func mainColor(picture image.Image) string {
	type sum struct{ r, g, b, weight float64 }
	var hues [12]sum
	var all sum
	add := func(to *sum, r, g, b, weight float64) {
		to.r, to.g, to.b, to.weight = to.r+r*weight, to.g+g*weight, to.b+b*weight, to.weight+weight
	}
	sample(picture, func(r, g, b, a float64) {
		if a < .1 {
			return
		}
		r, g, b = min(1, r/a), min(1, g/a), min(1, b/a)
		add(&all, r, g, b, 1)
		high, low := max(r, g, b), min(r, g, b)
		span := high - low
		if span < .08 {
			return
		}
		var hue float64
		switch high {
		case r:
			hue = math.Mod((g-b)/span+6, 6)
		case g:
			hue = (b-r)/span + 2
		default:
			hue = (r-g)/span + 4
		}
		add(&hues[int(hue*2)%12], r, g, b, span*span)
	})
	best := slices.MaxFunc(hues[:], func(a, b sum) int {
		switch {
		case a.weight < b.weight:
			return -1
		case a.weight > b.weight:
			return 1
		}
		return 0
	})
	if best.weight < all.weight*.0015 {
		best = all
	}
	if best.weight == 0 {
		return "#7a8088"
	}
	channel := func(value float64) int { return int(math.Round(value / best.weight * 255)) }
	return fmt.Sprintf("#%02x%02x%02x", channel(best.r), channel(best.g), channel(best.b))
}
