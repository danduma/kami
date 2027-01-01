package pictures

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/png"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"testing"
)

func noisy(width, height int) image.Image {
	picture, chance := image.NewRGBA(image.Rect(0, 0, width, height)), rand.New(rand.NewSource(1))
	for y := range height {
		for x := range width {
			picture.Set(x, y, color.RGBA{uint8(chance.Intn(256)), uint8(x), uint8(y), 255})
		}
	}
	return picture
}

func ask(key, query string, data []byte, tag string) (*httptest.ResponseRecorder, bool) {
	w, r := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/picture"+query, nil)
	if tag != "" {
		r.Header.Set("If-None-Match", tag)
	}
	return w, Serve(w, r, key, int64(len(data)), func() ([]byte, error) { return data, nil })
}

func TestAClientGetsASmallCopyOnlyWhenItAsks(t *testing.T) {
	var original bytes.Buffer
	if err := png.Encode(&original, noisy(1100, 1380)); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"", "?preview=", "?preview=5000"} {
		if w, served := ask("meme", query, original.Bytes(), ""); served || w.Body.Len() != 0 || len(w.Header()) != 0 {
			t.Fatalf("%q was answered with a copy", query)
		}
	}
	for query, height := range map[string]int{"?preview=640": 640, "?preview=1600": 1380} {
		w, served := ask("meme", query, original.Bytes(), "")
		config, format, err := image.DecodeConfig(w.Body)
		if !served || err != nil || format != "jpeg" || config.Height != height || w.Header().Get("Content-Type") != "image/jpeg" {
			t.Fatalf("%s: %v %v %s %+v", query, served, err, format, config)
		}
		if w, served = ask("meme", query, original.Bytes(), w.Header().Get("ETag")); !served || w.Code != http.StatusNotModified {
			t.Fatalf("%s: what the client has was sent again: %d", query, w.Code)
		}
	}
	first, _ := ask("meme", "?preview=640", original.Bytes(), "")
	if w, _ := ask("meme, changed", "?preview=640", original.Bytes(), first.Header().Get("ETag")); w.Code != http.StatusOK {
		t.Fatalf("a changed file answered %d", w.Code)
	}
}

func TestWhatCannotBeMadeSmallerIsLeftToTheCaller(t *testing.T) {
	var moving bytes.Buffer
	if err := gif.Encode(&moving, noisy(700, 700), nil); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{"gif": moving.Bytes(), "text": bytes.Repeat([]byte("words "), 20_000), "small": []byte("tiny")} {
		if w, served := ask(name, "?preview=640", data, ""); served || w.Body.Len() != 0 {
			t.Fatalf("%s was answered with a copy", name)
		}
	}
	w, r := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/picture?preview=640", nil)
	if Serve(w, r, "gone", worthwhile, func() ([]byte, error) { return nil, errors.New("gone") }) {
		t.Fatal("a file that cannot be read was answered")
	}
}
