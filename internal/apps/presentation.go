package apps

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"regexp"
	"slices"
	"strings"
)

// Presentation is the part of kami.json about looks. Everything has a default, so a
// value that cannot be used is left out and never keeps an App from opening.
type Presentation struct {
	Name     string  `json:"name,omitempty"`
	Icon     string  `json:"icon,omitempty"`
	Accent   string  `json:"accent,omitempty"`   // #rrggbb
	TitleBar string  `json:"titleBar,omitempty"` // standard, accent or floating
	Widget   *Widget `json:"widget,omitempty"`
	// Shows names what of Kami's the App can draw in place of a plain card: "post".
	Shows []string `json:"shows,omitempty"`
}

// Widget says that the App's page can be used inside a chat, not only on the full screen.
type Widget struct {
	Height  int             `json:"height,omitempty"`  // Before the page says its own, in pixels.
	Example json.RawMessage `json:"example,omitempty"` // What show_app can give it.
}

// MaxInputBytes is the most that show_app gives a page.
const MaxInputBytes = 16 << 10

var accentColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// Presentation returns nil for an App whose live build says nothing about its looks.
func (s *Store) Presentation(ctx context.Context, id string) (*Presentation, error) {
	if _, err := s.Get(ctx, id); err != nil {
		return nil, err
	}
	return s.look(id)
}

func (s *Store) look(id string) (*Presentation, error) {
	s.appMu.RLock()
	defer s.appMu.RUnlock()
	raw, err := s.manifest(id)
	if errors.Is(err, ErrInvalid) || raw == nil {
		if errors.Is(err, ErrInvalid) {
			err = nil
		}
		return nil, err
	}
	if err != nil {
		return nil, err
	}
	var content map[string]json.RawMessage
	if json.Unmarshal(raw, &content) != nil {
		return nil, nil // The owner hears of a broken kami.json through its jobs.
	}
	text := func(name string, limit int) string {
		var value string
		if json.Unmarshal(content[name], &value) != nil || len(value) > limit {
			return ""
		}
		return strings.TrimSpace(value)
	}
	found := Presentation{Name: text("name", 200), Icon: text("icon", 200), Accent: text("accent", 7), TitleBar: text("titleBar", 20)}
	if !accentColor.MatchString(found.Accent) {
		found.Accent = ""
	}
	if !slices.Contains([]string{"standard", "accent", "floating"}, found.TitleBar) {
		found.TitleBar = ""
	}
	found.Widget = widget(content["widget"])
	if shows := []string{}; json.Unmarshal(content["shows"], &shows) == nil && slices.Contains(shows, "post") {
		found.Shows = []string{"post"}
	}
	if reflect.ValueOf(found).IsZero() {
		return nil, nil
	}
	return &found, nil
}

// widgetIn reads the widget of a kami.json that is not live yet.
func widgetIn(manifest []byte) *Widget {
	var content struct{ Widget json.RawMessage }
	_ = json.Unmarshal(manifest, &content)
	return widget(content.Widget)
}

// widget is nil unless the App has one. `{}` is enough for that.
func widget(raw json.RawMessage) *Widget {
	var content map[string]json.RawMessage
	if json.Unmarshal(raw, &content) != nil || content == nil {
		return nil
	}
	found := &Widget{Example: content["example"]}
	var height float64
	if json.Unmarshal(content["height"], &height) == nil && height >= 1 && height <= 2000 {
		found.Height = int(height)
	}
	if len(found.Example) > MaxInputBytes {
		found.Example = nil
	}
	return found
}
