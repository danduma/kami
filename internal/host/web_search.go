package host

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"sync"

	"kami/internal/providersettings"
	webproviders "kami/providers/web"
	"kami/providers/web/keenable"
	"kami/web"
)

// keylessSearch answers without a key. It searches when no service is set up, and when the
// chosen one fails: an agent that cannot search gives up on what it was asked to find.
const keylessSearch = keenable.ID

type hostWebSearch struct {
	mu             sync.RWMutex
	provider       web.SearchProvider
	selection      providersettings.Selection
	defaultFactory web.Factory
	// keyless makes the service for keylessSearch. Tests put a stand-in here.
	keyless func() (web.SearchProvider, error)
}

func (s *hostWebSearch) configured() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.provider != nil
}

func (s *hostWebSearch) Search(ctx context.Context, request web.SearchRequest) (web.SearchResult, error) {
	s.mu.RLock()
	provider := s.provider
	s.mu.RUnlock()
	if provider == nil {
		return s.searchKeyless(ctx, request)
	}
	result, err := provider.Search(ctx, request)
	if err == nil || ctx.Err() != nil || provider.Name() == keylessSearch {
		return result, err
	}
	slog.Warn("web search failed, trying the one without a key", "provider", provider.Name(), "error", err)
	if other, failed := s.searchKeyless(ctx, request); failed == nil {
		return other, nil
	}
	return result, err // What the owner can repair is the service that they chose.
}

func (s *hostWebSearch) searchKeyless(ctx context.Context, request web.SearchRequest) (web.SearchResult, error) {
	open := s.keyless
	if open == nil {
		open = func() (web.SearchProvider, error) { return webproviders.New(keylessSearch, web.Options{}) }
	}
	provider, err := open()
	if err != nil {
		return web.SearchResult{}, err
	}
	return provider.Search(ctx, request)
}

func (s *hostWebSearch) handle(w http.ResponseWriter, r *http.Request) {
	settings, ok := decodeProviderSelection(w, r)
	if !ok {
		return
	}
	if err := s.configure(settings); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
func (s *hostWebSearch) configure(settings providersettings.Selection) error {
	if settings.Provider == "" {
		settings.Provider = webproviders.Default
	}
	factory, supported := webproviders.Lookup(settings.Provider)
	if !supported || settings.Model != "" {
		return errors.New("invalid web search settings")
	}
	if settings.Provider == webproviders.Default {
		factory = s.defaultFactory
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.selection == settings {
		return nil
	}
	var provider web.SearchProvider
	if settings.APIKey != "" || webproviders.KeyOptional(settings.Provider) {
		var err error
		provider, err = factory(web.Options{APIKey: settings.APIKey})
		if err != nil {
			return errors.New("invalid web search settings")
		}
	}
	s.provider, s.selection = provider, settings
	return nil
}

func decodeProviderSelection(w http.ResponseWriter, r *http.Request) (providersettings.Selection, bool) {
	var settings providersettings.Selection
	if r.Method != http.MethodPut {
		w.Header().Set("Allow", http.MethodPut)
		w.WriteHeader(http.StatusMethodNotAllowed)
		return settings, false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&settings) != nil || decoder.Decode(new(any)) != io.EOF || !providersettings.ValidAPIKey(settings.APIKey) {
		http.Error(w, "invalid provider settings", http.StatusBadRequest)
		return settings, false
	}
	return settings, true
}
