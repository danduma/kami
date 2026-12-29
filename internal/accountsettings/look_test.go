package accountsettings

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func askModels(t *testing.T, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	out := httptest.NewRecorder()
	new(Store).ModelsHTTP(out, httptest.NewRequest(method, settingsPath+path, strings.NewReader(body)))
	return out
}

func TestLookListsTheModelsOfAnAddressAndChecksTheKey(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if r.URL.Path == "/claude/models" {
			if key = r.Header.Get("x-api-key"); r.Header.Get("anthropic-version") == "" || r.URL.Query().Get("limit") == "" {
				t.Error("not asked as Anthropic wants it")
			}
		}
		switch {
		case r.URL.Path == "/moved/models":
			http.Redirect(w, r, "/v1/models", http.StatusFound)
		case r.URL.Path == "/none/models":
			http.NotFound(w, r)
		case key != "good":
			w.WriteHeader(http.StatusUnauthorized)
		case r.URL.Path == "/claude/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"writer-2","display_name":"Writer 2"}]}`))
		default:
			_, _ = w.Write([]byte(`{"data":[{"id":"old","created":1},{"id":"text-embedding-3","created":9},{"id":"new","created":5}]}`))
		}
	}))
	defer provider.Close()
	for _, test := range []struct {
		path, protocol, key, want string
		code                      int
	}{
		{"/v1", "responses", "good", `{"models":[{"id":"new"},{"id":"old"}]}`, 200},
		{"/v1/", "", " good ", `{"models":[{"id":"new"},{"id":"old"}]}`, 200},
		{"/claude", "anthropic_messages", "good", `{"models":[{"id":"writer-2","name":"Writer 2"}]}`, 200},
		{"/v1", "responses", "wrong", `{"error":"model_key_refused"}`, 422},
		{"/none", "responses", "good", `{"error":"model_list_unavailable"}`, 422},
		{"/moved", "responses", "good", `{"error":"model_list_unavailable"}`, 422},
		{"/v1", "morse", "good", `{"error":"invalid_model_endpoint"}`, 400},
	} {
		out := askModels(t, "POST", "/look", `{"protocol":"`+test.protocol+`","baseUrl":"`+provider.URL+test.path+`","apiKey":"`+test.key+`"}`)
		if out.Code != test.code || strings.TrimSpace(out.Body.String()) != test.want {
			t.Errorf("%s with %q: %d %s", test.path, test.key, out.Code, out.Body)
		}
	}
	provider.Close()
	if out := askModels(t, "POST", "/look", `{"baseUrl":"`+provider.URL+`/v1","apiKey":"good"}`); !strings.Contains(out.Body.String(), "model_address_unreachable") {
		t.Error(out.Code, out.Body)
	}
	if out := askModels(t, "POST", "/look", `{"baseUrl":"file:///etc/passwd"}`); out.Code != 400 {
		t.Error(out.Code, out.Body)
	}
}

func TestLocalFindsProgramsThatAnswer(t *testing.T) {
	program := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"small:8b","created":3},{"id":"nomic-embed-text","created":4}]}`))
	}))
	defer program.Close()
	address, _ := url.Parse(program.URL)
	programs, hosts := localPrograms, localHosts
	defer func() { localPrograms, localHosts = programs, hosts }()
	localPrograms = []struct{ id, name, port string }{{"ollama", "Ollama", address.Port()}, {"lmstudio", "LM Studio", "1"}}
	localHosts = []string{"127.0.0.1"}
	out := askModels(t, "GET", "/local", "")
	if want := `{"programs":[{"id":"ollama","name":"Ollama","baseUrl":"` + program.URL + `/v1","models":[{"id":"small:8b"}]}]}`; out.Code != 200 || strings.TrimSpace(out.Body.String()) != want {
		t.Fatalf("%d %s", out.Code, out.Body)
	}
}
