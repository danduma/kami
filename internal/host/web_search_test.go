package host

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kami/web"
)

func TestWebSearchSettingsSwitchLiveProviders(t *testing.T) {
	var host hostWebSearch
	apply := func(body string, status int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPut, "/internal/host/web-search", strings.NewReader(body))
		out := httptest.NewRecorder()
		host.handle(out, req)
		if out.Code != status {
			t.Fatalf("apply settings: got HTTP %d, want %d", out.Code, status)
		}
	}
	apply(`{"provider":"zhipu","apiKey":"fixture-key"}`, 204)
	if host.provider == nil || host.provider.Name() != "zhipu" {
		t.Fatal("Zhipu provider was not installed")
	}
	apply(`{"provider":"doubao","apiKey":"fixture-key"}`, 204)
	if host.provider == nil || host.provider.Name() != "doubao" {
		t.Fatal("Doubao did not replace Zhipu")
	}
	apply(`{"provider":"unknown","apiKey":"fixture-key"}`, 400)
	if host.provider.Name() != "doubao" {
		t.Fatal("invalid settings replaced the selected provider")
	}
	apply(`{"provider":"doubao","apiKey":""}`, 204)
	if host.configured() {
		t.Fatal("removing the active key kept a live search client")
	}
}

func TestWebSearchSettingsInstallKeyOptionalProviderWithoutKey(t *testing.T) {
	var host hostWebSearch
	apply := func(body string, status int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPut, "/internal/host/web-search", strings.NewReader(body))
		out := httptest.NewRecorder()
		host.handle(out, req)
		if out.Code != status {
			t.Fatalf("apply settings: got HTTP %d, want %d", out.Code, status)
		}
	}
	apply(`{"provider":"keenable","apiKey":""}`, 204)
	if host.provider == nil || host.provider.Name() != "keenable" {
		t.Fatal("Keenable was not installed without a key")
	}
	apply(`{"provider":"tavily","apiKey":""}`, 204)
	if host.configured() {
		t.Fatal("a provider that needs a key was installed without one")
	}
}

type searchStub struct {
	name string
	err  error
}

func (s searchStub) Name() string { return s.name }

func (s searchStub) Search(context.Context, web.SearchRequest) (web.SearchResult, error) {
	return web.SearchResult{Sources: []web.SearchSource{{URL: "https://" + s.name + ".example/"}}}, s.err
}

// An agent that cannot search gives up, so search works without any setup and outlives the
// service that the owner chose.
func TestWebSearchAlwaysHasAServiceToAsk(t *testing.T) {
	chosen, keyless := errors.New("quota used up"), errors.New("unreachable")
	for name, c := range map[string]struct {
		provider web.SearchProvider
		keyless  error
		from     string
		err      error
	}{
		"nothing set up":     {nil, nil, "keenable", nil},
		"chosen one works":   {searchStub{"brave", nil}, nil, "brave", nil},
		"chosen one fails":   {searchStub{"brave", chosen}, nil, "keenable", nil},
		"both fail":          {searchStub{"brave", chosen}, keyless, "", chosen},
		"keyless one chosen": {searchStub{"keenable", chosen}, nil, "", chosen},
	} {
		search := hostWebSearch{provider: c.provider, keyless: func() (web.SearchProvider, error) { return searchStub{"keenable", c.keyless}, nil }}
		result, err := search.Search(t.Context(), web.SearchRequest{Query: "hotel"})
		if !errors.Is(err, c.err) || err == nil && result.Sources[0].URL != "https://"+c.from+".example/" {
			t.Errorf("%s: %+v, %v", name, result, err)
		}
	}
}
