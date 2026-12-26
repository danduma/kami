// Package speech keeps provider selection and credentials on the Host.
package speech

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"kami/internal/speech/live"
	"kami/internal/speech/models"
)

// Where speech becomes text, besides the ids of the models on the Host.
const (
	// Auto is the device's own recogniser where it is good. Where it is not, or there is none,
	// it is ChatGPT if the owner is signed in, or else a model that was downloaded. The device
	// knows which it is and names the source with each recording.
	Auto    = "auto"
	Device  = "device"
	ChatGPT = "chatgpt"
	Local   = "local"
	Outside = "outside"
)

var ErrDevice = errors.New("device_recognition")

type Audio struct {
	WAV      []byte
	Source   string // that the device chose, for Auto
	Language string
	Hints    []string
}

// Text replaces the current chunk's text. Final closes that chunk, not the microphone.
type Update struct {
	Text  string `json:"text"`
	Final bool   `json:"final"`
	Error string `json:"error,omitempty"`
}
type Provider interface {
	Transcribe(context.Context, Audio, func(Update) error) error
}
type Factory func(Settings) Provider

type Settings struct {
	Source    string `json:"source"`
	LocalURL  string `json:"localUrl,omitempty"`
	APIKey    string `json:"apiKey,omitempty"`
	HasAPIKey bool   `json:"hasApiKey"`
}

// View is what clients see of the settings.
type View struct {
	Settings
	ChatGPT bool          `json:"chatgpt"` // whether the owner is signed in, so calls work too
	Models  []models.Info `json:"models"`
}
type Service struct {
	SignedIn func() bool    // to ChatGPT
	Prepare  func(string)   // gets a source ready while the person still speaks
	Models   *models.Engine // nil where the Host has none
	Calls    *live.Calls    // nil where the Host has none

	mu       sync.RWMutex
	path     string
	settings Settings
	provider Factory
}

func Open(path string, providers ...Factory) (*Service, error) {
	s := &Service{path: path, settings: Settings{Source: Auto, LocalURL: "http://host.docker.internal:8178/inference"}}
	if len(providers) > 0 {
		s.provider = providers[0]
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &s.settings); err != nil {
		return nil, err
	}
	return s, nil
}
func (s *Service) Settings() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c := s.settings
	c.HasAPIKey = c.APIKey != ""
	c.APIKey = ""
	return c
}

func (s *Service) View() View {
	v := View{Settings: s.Settings(), ChatGPT: s.SignedIn != nil && s.SignedIn(), Models: []models.Info{}}
	if s.Models != nil {
		v.Models = s.Models.List()
	}
	return v
}

// Busy says that a download or a call is under way, which must not end with an idle Host.
func (s *Service) Busy() bool {
	return s.Models != nil && s.Models.Busy() || s.Calls != nil && s.Calls.Busy()
}

func (s *Service) Close() {
	if s.Calls != nil {
		s.Calls.Close()
	}
	if s.Models != nil {
		s.Models.Close()
	}
}

// source is where a recording goes. The device can only choose with the setting Auto, and
// only what Auto stands for.
func (s *Service) source(asked string) string {
	v := s.View()
	if v.Source != Auto {
		return v.Source
	}
	able := []string{}
	if v.ChatGPT {
		able = append(able, ChatGPT)
	}
	for _, model := range v.Models {
		if model.Installed {
			able = append(able, model.ID)
		}
	}
	switch {
	case slices.Contains(able, asked):
		return asked
	case len(able) > 0:
		return able[0]
	}
	return Device
}

// LocalURL admits only a service on the computer running the Host. Each Host is a container, so
// that computer is host.docker.internal and loopback is the container itself. Neither can opt into
// outside audio.
func LocalURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || u.User != nil {
		return false
	}
	host := u.Hostname()
	return host == "localhost" || host == "host.docker.internal" || net.ParseIP(host).IsLoopback()
}
func (s *Service) Save(c Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !slices.Contains([]string{Auto, Device, ChatGPT, Local, Outside}, c.Source) && (s.Models == nil || !s.Models.Known(c.Source)) {
		return errors.New("invalid_speech_source")
	}
	if c.LocalURL == "" {
		c.LocalURL = s.settings.LocalURL
	}
	if c.Source == Local && !LocalURL(c.LocalURL) {
		return errors.New("invalid_local_speech_url")
	}
	if c.APIKey == "" {
		c.APIKey = s.settings.APIKey
	}
	if c.Source == Outside && c.APIKey == "" {
		return errors.New("speech_key_required")
	}
	c.HasAPIKey = false
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), ".speech-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), s.path); err != nil {
		return err
	}
	s.settings = c
	return nil
}
func (s *Service) Transcribe(ctx context.Context, a Audio, emit func(Update) error) error {
	s.mu.RLock()
	c, factory := s.settings, s.provider
	s.mu.RUnlock()
	c.Source = s.source(a.Source)
	if c.Source == Device {
		return ErrDevice
	}
	if factory == nil {
		return errors.New("speech_unavailable")
	}
	p := factory(c)
	if p == nil {
		return errors.New("speech_unavailable")
	}
	return p.Transcribe(ctx, a, emit)
}
