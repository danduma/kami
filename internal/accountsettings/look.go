package accountsettings

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/internal/modelsettings"
)

// Reasons why the models of an address cannot be listed.
var (
	errKeyRefused  = errors.New("model_key_refused")
	errUnreachable = errors.New("model_address_unreachable")
	errNoModelList = errors.New("model_list_unavailable")
)

// OfferedModel is a model that an address says it has.
type OfferedModel struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

// LocalModels is a program on the computer where Kami runs that answers with its own models.
type LocalModels struct {
	ID      string         `json:"id"`
	Name    string         `json:"name"`
	BaseURL string         `json:"baseUrl"`
	Models  []OfferedModel `json:"models"`
}

// localPrograms answer at these ports, both with OpenAI's Responses protocol.
var localPrograms = []struct{ id, name, port string }{{"ollama", "Ollama", "11434"}, {"lmstudio", "LM Studio", "1234"}}

// localHosts are the names of that computer: from inside a container, and without one.
var localHosts = []string{"host.docker.internal", "127.0.0.1"}

// A key must not follow a redirect to another address.
var lookClient = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// offeredModels asks an address for its models, which also tells whether it takes the key.
func offeredModels(ctx context.Context, protocol, baseURL, key string) ([]OfferedModel, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(baseURL, "/")+"/models", nil)
	if err != nil {
		return nil, errUnreachable
	}
	if modelsettings.NormalizeProtocol(protocol) == modelsettings.AnthropicMessages {
		request.URL.RawQuery = "limit=1000"
		request.Header.Set("x-api-key", key)
		request.Header.Set("anthropic-version", "2023-06-01")
	} else if key != "" {
		request.Header.Set("Authorization", "Bearer "+key)
	}
	response, err := lookClient.Do(request)
	if err != nil {
		return nil, errUnreachable
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, errKeyRefused
	default:
		return nil, errNoModelList
	}
	type listed struct {
		ID          string `json:"id"`
		DisplayName string `json:"display_name"`
		Created     int64  `json:"created"`
	}
	var list struct {
		Data []listed `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(&list); err != nil {
		return nil, errNoModelList
	}
	// The newest first, where the address tells.
	slices.SortStableFunc(list.Data, func(a, b listed) int { return cmp.Compare(b.Created, a.Created) })
	models := []OfferedModel{}
	for _, model := range list.Data {
		if model.ID != "" && talks(model.ID) {
			models = append(models, OfferedModel{ID: model.ID, Name: model.DisplayName})
		}
	}
	if len(models) == 0 {
		return nil, errNoModelList
	}
	return models, nil
}

// talks leaves out what cannot answer in a chat, as far as its name tells. Whoever needs
// such a model all the same types its name in the settings.
func talks(id string) bool {
	id = strings.ToLower(id)
	return !slices.ContainsFunc([]string{"embed", "whisper", "tts", "dall-e", "image", "moderation", "realtime", "audio", "transcribe", "sora", "davinci", "babbage", "instruct-0914", "rerank"},
		func(word string) bool { return strings.Contains(id, word) })
}

// localModels looks for the known programs, all at once.
func localModels(ctx context.Context) []LocalModels {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	found := make([]*LocalModels, len(localPrograms))
	var asked sync.WaitGroup
	for i, program := range localPrograms {
		asked.Go(func() {
			for _, host := range localHosts {
				address := "http://" + host + ":" + program.port + "/v1"
				if models, err := offeredModels(ctx, modelsettings.Responses, address, ""); err == nil {
					found[i] = &LocalModels{ID: program.id, Name: program.name, BaseURL: address, Models: models}
					return
				}
			}
		})
	}
	asked.Wait()
	programs := []LocalModels{}
	for _, one := range found {
		if one != nil {
			programs = append(programs, *one)
		}
	}
	return programs
}

// lookHTTP answers what can be chosen before anything is saved.
func (s *Store) lookHTTP(w http.ResponseWriter, r *http.Request, path string) bool {
	switch {
	case path == "/local" && r.Method == http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"programs": localModels(r.Context())})
	case path == "/look" && r.Method == http.MethodPost:
		var input struct {
			Protocol string `json:"protocol"`
			BaseURL  string `json:"baseUrl"`
			APIKey   string `json:"apiKey"`
		}
		if !modelInput(w, r, &input) {
			return true
		}
		key := strings.TrimSpace(input.APIKey)
		address, err := url.Parse(strings.TrimSpace(input.BaseURL))
		if err != nil || address.Scheme != "http" && address.Scheme != "https" || address.Host == "" || address.User != nil ||
			!modelsettings.ValidProtocol(modelsettings.NormalizeProtocol(input.Protocol)) || len(key) > 4096 || strings.ContainsAny(key, "\r\n\x00") {
			httpError(w, http.StatusBadRequest, "invalid_model_endpoint")
			return true
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		models, err := offeredModels(ctx, input.Protocol, address.String(), key)
		if err != nil {
			httpError(w, http.StatusUnprocessableEntity, err.Error())
			return true
		}
		writeJSON(w, http.StatusOK, map[string]any{"models": models})
	default:
		return false
	}
	return true
}
