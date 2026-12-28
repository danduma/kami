package keeper

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newPage(t *testing.T) (*fixture, *Service) {
	t.Helper()
	f := newFixture(t)
	s := &Service{Keeper: f.keeper(), at: &installation{folder: t.TempDir()}}
	if err := s.store.Change(func(state *State) error { state.Code = "ABCDEFGHJKLM"; return nil }); err != nil {
		t.Fatal(err)
	}
	return f, s
}

func (s *Service) copied(t *testing.T, account, name, made string) {
	t.Helper()
	folder := filepath.Join(s.at.folder, copiesFolder, account, name+"-host")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, copyRecord), []byte(`{"made":"`+made+`","files":10,"bytes":2100000000}`), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestTheRecoveryPage(t *testing.T) {
	f, s := newPage(t)
	page := s.page()
	var cookie *http.Cookie
	send := func(method, path string, form url.Values, change func(*http.Request)) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, "http://127.0.0.1:8081"+path, strings.NewReader(form.Encode()))
		if method == http.MethodPost {
			r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			r.Header.Set("Origin", "http://127.0.0.1:8081")
		}
		if cookie != nil {
			r.AddCookie(cookie)
		}
		if change != nil {
			change(r)
		}
		w := httptest.NewRecorder()
		page.ServeHTTP(w, r)
		return w
	}
	if w := send("GET", "/", nil, nil); w.Code != 200 || strings.Contains(w.Body.String(), "alice") || !strings.Contains(w.Body.String(), "Recovery code") {
		t.Fatal("the page tells something without the code", w.Body)
	}
	do := url.Values{"account": {"alice"}, "action": {"factory"}}
	if w := send("POST", "/do", do, nil); w.Code != http.StatusSeeOther || f.actions != 0 {
		t.Fatal("it acts without the code")
	}
	if w := send("POST", "/open", url.Values{"code": {"ABCDEFGHJKLX"}}, nil); len(w.Result().Cookies()) != 0 {
		t.Fatal("a wrong code opens it")
	}
	w := send("POST", "/open", url.Values{"code": {"abcd-efgh jklm"}}, nil)
	if len(w.Result().Cookies()) != 1 {
		t.Fatal("the code does not open it")
	}
	cookie = w.Result().Cookies()[0]
	if !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || strings.Contains(cookie.Value, "ABCD") {
		t.Fatalf("%+v", cookie)
	}
	for name, change := range map[string]func(*http.Request){
		"another site":             func(r *http.Request) { r.Header.Set("Origin", "https://example.com") },
		"no origin":                func(r *http.Request) { r.Header.Del("Origin") },
		"a name for this computer": func(r *http.Request) { r.Host = "example.com:8081"; r.Header.Set("Origin", "http://example.com:8081") },
		"a program in a container": func(r *http.Request) { r.Host = "host.docker.internal:8081" },
	} {
		if w := send("POST", "/do", do, change); w.Code != http.StatusForbidden || f.actions != 0 {
			t.Fatal(name, w.Code)
		}
	}

	if err := s.Install(t.Context(), "alice", "good"); err != nil {
		t.Fatal(err)
	}
	if w := send("GET", "/", nil, nil); !strings.Contains(w.Body.String(), `value="keep"`) || !strings.Contains(w.Body.String(), `name="name" value="factory"`) || strings.Contains(w.Body.String(), `http-equiv="refresh"`) {
		t.Fatal("a new version cannot be kept here", w.Body)
	}
	send("POST", "/do", url.Values{"account": {"alice"}, "action": {"keep"}, "name": {"good"}}, nil)
	f.settled("good", 7)
	if err := s.Install(t.Context(), "alice", "better"); err != nil {
		t.Fatal(err)
	}
	if err := s.Keep("alice", "better"); err != nil {
		t.Fatal(err)
	}
	if w := send("GET", "/", nil, nil); !strings.Contains(w.Body.String(), `name="name" value="good"`) {
		t.Fatal("the version before is not offered", w.Body)
	}
	send("POST", "/do", url.Values{"account": {"alice"}, "action": {"last"}, "name": {"good"}}, nil)
	f.settled("good", 7)

	f.copies["2030-older"] = [2]int{1, 3}
	if w := send("POST", "/do", url.Values{"account": {"alice"}, "action": {"restore"}, "name": {"2030-older"}}, nil); w.Code != http.StatusNotFound {
		t.Fatal("restored a copy that is not there", w.Code)
	}
	s.copied(t, "alice", "2030-older", "2030-01-01T08:30:00Z")
	if w := send("GET", "/", nil, func(r *http.Request) { r.Header.Set("Accept-Language", "zh-CN,zh") }); !strings.Contains(w.Body.String(), "2030-01-01 08:30 UTC, 2.1 GB") || !strings.Contains(w.Body.String(), "恢复此副本") {
		t.Fatal(w.Body)
	}
	send("POST", "/do", url.Values{"account": {"alice"}, "action": {"restore"}, "name": {"2030-older"}}, nil)
	f.settled("good", 3)
	send("POST", "/do", do, nil)
	f.settled(Factory, 3)
}

func TestThePageHasTheSameWordsInBothLanguages(t *testing.T) {
	for word, text := range words["en"] {
		if other := words["zh"][word]; other == "" || strings.Count(other, "%d") != strings.Count(text, "%d") {
			t.Errorf("%s: %q", word, other)
		}
	}
	if len(words["en"]) != len(words["zh"]) {
		t.Error("one language has more words")
	}
}
