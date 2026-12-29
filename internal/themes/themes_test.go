package themes

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func picture(t *testing.T, at func(x, y int) color.Color) []byte {
	t.Helper()
	drawn := image.NewNRGBA(image.Rect(0, 0, 60, 60))
	for y := range 60 {
		for x := range 60 {
			drawn.Set(x, y, at(x, y))
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, drawn); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func plain(t *testing.T, c color.Color) []byte {
	return picture(t, func(int, int) color.Color { return c })
}

func newStore(t *testing.T) (*Store, *int) {
	changes := 0
	store := New(filepath.Join(t.TempDir(), "themes"), filepath.Join(t.TempDir(), "storages", "chat-themes.json"))
	store.Changed = func() { changes++ }
	return store, &changes
}

func TestShippedThemesAreComplete(t *testing.T) {
	store, _ := newStore(t)
	found, problems, err := store.List()
	if err != nil || len(problems) > 0 || len(found) != 16 || found[0].Slug != "work" || found[1].Slug != "travel" || found[2].Slug != "health" {
		t.Fatalf("%d themes, %v, %v", len(found), problems, err)
	}
	for _, theme := range found {
		modes := []string{"light"}
		if theme.Fit == Cover {
			modes = append(modes, "dark")
		}
		for _, mode := range modes {
			data, mime, err := store.picture(theme.Slug, mode)
			if err != nil || mime != "image/webp" {
				t.Fatalf("%s %s: %s %v", theme.Slug, mode, mime, err)
			}
			decoded, _, err := image.Decode(bytes.NewReader(data))
			if err != nil || theme.Fit == Tile && !clearGround(decoded) {
				t.Fatalf("%s %s: %v", theme.Slug, mode, err)
			}
		}
	}
}

func TestSaveChooseReplaceAndRemove(t *testing.T) {
	store, changes := newStore(t)
	orange := plain(t, color.NRGBA{230, 120, 40, 255})
	first, err := store.Save(Draft{Name: "  Night   train ", Picture: orange, Dark: plain(t, color.NRGBA{20, 20, 60, 255})})
	if err != nil {
		t.Fatal(err)
	}
	if first.Slug != "night-train" || first.Name != "Night train" || first.Color != "#e67828" || first.Fit != Cover || !first.Own || first.DarkPicture == "" {
		t.Fatalf("%+v", first)
	}
	second, err := store.Save(Draft{Name: "Night train", Picture: orange, Color: "#112233"})
	if err != nil || second.Slug != "night-train-2" || second.Color != "#112233" {
		t.Fatalf("%+v %v", second, err)
	}
	// Names of Kami's own themes and of parts of the address stay free.
	for name, want := range map[string]string{"Travel": "travel-2", "Chats": "chats-2", "Standard": "standard-2", "Zug nach Köln!": "zug-nach-köln", "🌙": "theme"} {
		if made, err := store.Save(Draft{Name: name, Picture: orange}); err != nil || made.Slug != want {
			t.Fatalf("%s: %+v %v", name, made, err)
		}
	}

	chat, other := uuid.NewString(), uuid.NewString()
	if err := errors.Join(store.Choose(chat, Choice{Theme: first.Slug, Color: "#AABBCC"}), store.Choose(other, Choice{Theme: Standard, Color: "#aabbcc"})); err != nil {
		t.Fatal(err)
	}
	view, err := New(store.folder, store.state).View() // As after a restart.
	if err != nil || view.Chats[chat] != (Choice{first.Slug, "#aabbcc"}) || view.Chats[other] != (Choice{Theme: Standard}) {
		t.Fatalf("%+v %v", view.Chats, err)
	}

	replaced, err := store.Save(Draft{Name: "Night train", Picture: plain(t, color.NRGBA{40, 120, 230, 255}), Replace: first.Slug})
	if err != nil || replaced.Slug != first.Slug || replaced.Picture == first.Picture || replaced.DarkPicture != "" || replaced.Color != "#2878e6" {
		t.Fatalf("%+v %v", replaced, err)
	}
	if err := store.Remove(first.Slug); err != nil {
		t.Fatal(err)
	}
	if view, _ = store.View(); len(view.Chats) != 1 || view.Chats[other].Theme != Standard {
		t.Fatalf("%+v", view.Chats)
	}
	if err := store.Choose(other, Choice{}); err != nil {
		t.Fatal(err)
	}
	if view, _ = store.View(); len(view.Chats) != 0 {
		t.Fatalf("%+v", view.Chats)
	}
	if *changes != 12 {
		t.Fatalf("%d changes", *changes)
	}
	if left, _ := filepath.Glob(filepath.Join(store.folder, ".*")); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
}

func TestWhatCannotBeATheme(t *testing.T) {
	store, _ := newStore(t)
	good := plain(t, color.NRGBA{230, 120, 40, 255})
	for name, draft := range map[string]Draft{
		"no name": {Picture: good}, "long name": {Name: strings.Repeat("a", 61), Picture: good}, "no picture": {Name: "A"}, "no image": {Name: "A", Picture: []byte("<svg/>")},
		"color": {Name: "A", Picture: good, Color: "red"}, "fit": {Name: "A", Picture: good, Fit: "stretch"}, "tile without a clear ground": {Name: "A", Picture: good, Fit: Tile},
	} {
		if _, err := store.Save(draft); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	for _, slug := range []string{"travel", "gone", "", ".", "..", "../themes", ".new"} {
		if err := store.Remove(slug); !errors.Is(err, ErrNotFound) {
			t.Errorf("remove %q: %v", slug, err)
		}
		if _, err := store.Save(Draft{Name: "A", Picture: good, Replace: slug}); slug != "" && !errors.Is(err, ErrNotFound) {
			t.Errorf("replace %q: %v", slug, err)
		}
	}
	if err := store.Choose(uuid.NewString(), Choice{Theme: "gone"}); !errors.Is(err, ErrNotFound) {
		t.Error(err)
	}
	if err := store.Choose("../x", Choice{Theme: "travel"}); !errors.Is(err, ErrInvalid) {
		t.Error(err)
	}
	lines := picture(t, func(x, _ int) color.Color {
		if x%10 == 0 {
			return color.NRGBA{0, 0, 0, 255}
		}
		return color.NRGBA{}
	})
	if made, err := store.Save(Draft{Name: "Lines", Picture: lines, Fit: Tile, Color: "#2b93a0"}); err != nil || made.Fit != Tile {
		t.Errorf("%+v %v", made, err)
	}
}

// An agent writes into the folder too. What is wrong there leaves out that theme and no other.
func TestThemesWrittenByHand(t *testing.T) {
	store, _ := newStore(t)
	secret := filepath.Join(t.TempDir(), "secret.png")
	write := func(name string, data []byte) {
		t.Helper()
		file := filepath.Join(store.folder, name)
		if err := errors.Join(os.MkdirAll(filepath.Dir(file), 0o700), os.WriteFile(file, data, 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	good := plain(t, color.NRGBA{230, 120, 40, 255})
	if err := os.WriteFile(secret, good, 0o600); err != nil {
		t.Fatal(err)
	}
	write("sunset/theme.json", []byte(`{"name":"Sunset","color":"#E67828","picture":"a.png"}`))
	write("sunset/a.png", good)
	write("broken/theme.json", []byte(`{`))
	write("outside/theme.json", []byte(`{"name":"Outside","color":"#e67828","picture":"../sunset/a.png"}`))
	write("linked/theme.json", []byte(`{"name":"Linked","color":"#e67828","picture":"a.png"}`))
	write("script/theme.json", []byte(`{"name":"Script","color":"#e67828","picture":"a.svg"}`))
	write("missing/theme.json", []byte(`{"name":"Missing","color":"#e67828","picture":"a.png"}`))
	write("travel/theme.json", []byte(`{"name":"Travel","color":"#e67828","picture":"a.png"}`))
	write("travel/a.png", good)
	if err := os.Symlink(secret, filepath.Join(store.folder, "linked", "a.png")); err != nil {
		t.Fatal(err)
	}
	found, problems, err := store.List()
	if err != nil || len(found) != 17 || found[0].Slug != "sunset" || found[0].Color != "#e67828" || found[0].Fit != Cover || len(problems) != 6 {
		t.Fatalf("%+v\n%v\n%v", found[0], problems, err)
	}
}

func TestHTTP(t *testing.T) {
	store, _ := newStore(t)
	call := func(method, address string, body []byte, want int) *httptest.ResponseRecorder {
		t.Helper()
		answer := httptest.NewRecorder()
		store.ServeHTTP(answer, httptest.NewRequest(method, address, bytes.NewReader(body)))
		if answer.Code != want {
			t.Fatalf("%s %s: %d %s", method, address, answer.Code, answer.Body)
		}
		return answer
	}
	var made Theme
	if err := json.Unmarshal(call("POST", Path+"?name=Caf%C3%A9", plain(t, color.NRGBA{230, 120, 40, 255}), 201).Body.Bytes(), &made); err != nil || made.Name != "Café" {
		t.Fatalf("%+v %v", made, err)
	}
	shown := call("GET", made.Picture, nil, 200)
	if shown.Header().Get("Content-Type") != "image/png" || !strings.Contains(shown.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("%v", shown.Header())
	}
	chat := uuid.NewString()
	var view View
	if err := json.Unmarshal(call("PUT", Path+"/chats/"+chat, []byte(`{"theme":"travel"}`), 200).Body.Bytes(), &view); err != nil || view.Chats[chat].Theme != "travel" || len(view.Themes) != 17 {
		t.Fatalf("%+v %v", view.Chats, err)
	}
	call("GET", view.Themes[2].Picture, nil, 200)
	call("GET", Path+"/travel/dark", nil, 404)
	call("PUT", Path+"/chats/"+chat, []byte(`{"theme":"gone"}`), 404)
	call("PUT", Path+"/chats/"+chat, []byte(`nothing`), 400)
	call("POST", Path+"?name=A", []byte("no picture"), 400)
	call("DELETE", Path+"/travel", nil, 404)
	call("DELETE", strings.TrimSuffix(strings.SplitN(made.Picture, "?", 2)[0], "/light"), nil, 200)
	call("GET", made.Picture, nil, http.StatusNotFound)
}
