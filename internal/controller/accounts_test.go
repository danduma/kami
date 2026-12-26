package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// browser keeps cookies as a browser does, for several accounts at once.
type browser struct {
	t       *testing.T
	handler http.Handler
	cookies map[string]string
}

func (b *browser) do(method, path, account, body string) *httptest.ResponseRecorder {
	b.t.Helper()
	r := httptest.NewRequest(method, "http://127.0.0.1:8080"+path, strings.NewReader(body))
	if account != "" {
		r.Header.Set(UserHeader, account)
	}
	for name, value := range b.cookies {
		r.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	w := httptest.NewRecorder()
	b.handler.ServeHTTP(w, r)
	for _, cookie := range w.Result().Cookies() {
		if cookie.MaxAge < 0 {
			delete(b.cookies, cookie.Name)
		} else {
			b.cookies[cookie.Name] = cookie.Value
		}
	}
	return w
}

func (b *browser) expect(method, path, account, body string, code int) *httptest.ResponseRecorder {
	b.t.Helper()
	w := b.do(method, path, account, body)
	if w.Code != code {
		b.t.Fatalf("%s %s as %q: %d %s, want %d", method, path, account, w.Code, w.Body, code)
	}
	return w
}

func TestABrowserStaysSignedInToSeveralAccounts(t *testing.T) {
	served := make(chan string, 1)
	m := newTestManager(t, "docker", &fakeDriver{}, func(w http.ResponseWriter, r *http.Request) {
		if controlReply(w, r) {
			return
		}
		if r.Header.Get("Cookie") != "" || r.URL.Query().Has(accountQuery) {
			t.Error("the account or its session reached the Host", r.Header, r.URL)
		}
		served <- r.Header.Get("Authorization")
	})
	b := &browser{t, m.Handler(), map[string]string{}}
	const home, work = `{"userId":"home","password":"correct horse"}`, `{"userId":"work","password":"battery staple"}`
	b.expect("POST", "/v1/accounts", "", home, 201)
	b.expect("POST", "/v1/accounts", "", work, 201)
	for _, account := range []string{"home", "work"} {
		if err := m.Ensure(t.Context(), account); err != nil {
			t.Fatal(err)
		}
	}
	servedBy := func(account string) {
		t.Helper()
		record, err := m.Store.Get(t.Context(), account)
		if got := <-served; err != nil || got != "Bearer "+record.HostToken {
			t.Fatal("not served by the Host of", account, err)
		}
	}
	// A video element sends the cookies and no header, so its address names the account.
	video := "/v1/sessions/" + uuid.NewString() + "/files/content?inline=1&path=clip.mp4"
	for _, account := range []string{"home", "work", "home"} {
		b.expect("GET", "/v1/sessions", account, "", 200)
		servedBy(account)
		b.expect("GET", video+"&account="+account, "", "", 200)
		servedBy(account)
	}
	b.expect("GET", video, "", "", 401) // Nobody can tell whose it is.
	b.expect("GET", video+"&account=stranger", "", "", 401)
	b.expect("GET", "/v1/sessions?account=work", "home", "", 200) // The header decides.
	servedBy("home")
	b.expect("DELETE", "/v1/sessions/"+uuid.NewString()+"?account=home", "", "", 401) // Only for reading.
	b.expect("GET", "/assets/plugins/x/icon.png", "", "", 200)                        // The same for every account.
	<-served

	b.expect("DELETE", "/v1/session", "work", "", 204)
	b.expect("GET", "/v1/clients", "work", "", 401)
	b.expect("GET", "/v1/clients", "home", "", 200)
	b.expect("GET", video, "", "", 200) // Only one is left.
	servedBy("home")
}

// Browsers that signed in before a server knew several accounts have one cookie without a name.
func TestAnEarlierCookieGetsTheNameOfItsAccount(t *testing.T) {
	m := newTestManager(t, "docker", &fakeDriver{}, func(w http.ResponseWriter, r *http.Request) { controlReply(w, r) })
	for _, account := range []string{"home", "work"} {
		if err := m.CreateAccount(t.Context(), account); err != nil {
			t.Fatal(err)
		}
	}
	home, err := OpenSession(t.Context(), m.Store, "home")
	if err != nil {
		t.Fatal(err)
	}
	work, err := OpenSession(t.Context(), m.Store, "work")
	if err != nil {
		t.Fatal(err)
	}
	b := &browser{t, m.Handler(), map[string]string{sessionCookie: home.Token, accountCookie("work"): work.Token}}
	b.expect("GET", "/v1/clients", "home", "", 200)
	b.expect("DELETE", "/v1/session", "work", "", 204)
	b.expect("GET", "/v1/clients", "home", "", 200)
	b.do("POST", "/v1/host/start", "home", "{}") // Every client opens the account this way.
	if len(b.cookies) != 1 || b.cookies[accountCookie("home")] != home.Token {
		t.Fatal(b.cookies)
	}
	b.expect("DELETE", "/v1/session", "home", "", 204)
	if len(b.cookies) != 0 {
		t.Fatal(b.cookies)
	}
	if _, err := m.Store.Session(t.Context(), hashToken(home.Token)); err != ErrSessionNotFound {
		t.Fatal("the session outlived the sign-out", err)
	}
}

func TestASignedInAppCanCreateAnotherAccount(t *testing.T) {
	handler := (&Manager{Store: &memoryStore{records: map[string]Account{}}}).Handler()
	_, _ = authCall{method: "POST", path: "/v1/accounts", body: aliceAccount}.do(t, handler)
	_, phone := authCall{method: "POST", path: "/v1/session", body: aliceAccount, header: native("")}.do(t, handler)
	const work = `{"userId":"work","password":"battery staple"}`
	if w, _ := (authCall{method: "POST", path: "/v1/accounts", body: work, header: native("made up")}).do(t, handler); w.Code != 403 {
		t.Fatal(w.Code, w.Body)
	}
	w, created := authCall{method: "POST", path: "/v1/accounts", body: work, header: native(phone.Token)}.do(t, handler)
	if w.Code != 201 || created.UserID != "work" || created.Token == "" || created.Token == phone.Token {
		t.Fatal(w.Code, w.Body)
	}
	for _, token := range []string{phone.Token, created.Token} {
		if w, _ := (authCall{method: "GET", path: "/v1/clients", header: native(token)}).do(t, handler); w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
	}
}
