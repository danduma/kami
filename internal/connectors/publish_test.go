package connectors

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/internal/accountplugins"
)

func TestPublishFromTheGitHubAccount(t *testing.T) {
	f := newFixture(t)
	private := []accountplugins.Private{}
	f.options.Publication = func(_ context.Context, id, publisher string, own []accountplugins.Private) (accountplugins.Publication, error) {
		if id != "ledger" {
			return accountplugins.Publication{}, accountplugins.ErrNone
		}
		private = own
		return accountplugins.Publication{ID: id, Name: "Ledger", Version: "1.0.0", Publisher: publisher, Digest: "d1",
			Files: []accountplugins.PublishedFile{{Name: "connector.json", Data: []byte("{}")}, {Name: "main.mjs", Data: []byte("x")}}}, nil
	}
	forkPause = time.Millisecond
	t.Cleanup(func() { forkPause = 2 * time.Second })

	status, push, forking, exists := 200, false, 2, false
	bodies := map[string]map[string]any{}
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		at := r.Method + " " + r.URL.Path
		bodies[at] = body
		answer := func(code int, value any) { w.WriteHeader(code); _ = json.NewEncoder(w).Encode(value) }
		type o = map[string]any
		repo := strings.Replace(at, "/repos/danduma/", "/repos/mia/", 1)
		switch {
		case at == "GET /user":
			answer(200, o{"login": "mia", "id": 7})
		case at == "GET /repos/danduma/kami-plugins":
			answer(200, o{"full_name": "danduma/kami-plugins", "default_branch": "main", "permissions": o{"push": push}})
		case strings.HasSuffix(at, "/forks"):
			answer(status, o{"full_name": "mia/kami-plugins", "message": "no"})
		case strings.HasSuffix(at, "/merge-upstream"):
			if forking--; forking >= 0 {
				answer(404, o{})
				return
			}
			answer(200, o{})
		case repo == "GET /repos/mia/kami-plugins/git/ref/heads/main":
			answer(200, o{"object": o{"sha": "head"}})
		case repo == "GET /repos/mia/kami-plugins/git/commits/head":
			answer(200, o{"tree": o{"sha": "base"}})
		case repo == "GET /repos/mia/kami-plugins/git/trees/base":
			answer(200, o{"tree": []o{{"path": "community/ledger/old.mjs", "type": "blob"}, {"path": "community/ledger/main.mjs", "type": "blob"}, {"path": "community/other/main.mjs", "type": "blob"}}})
		case at == "POST /repos/danduma/kami-plugins/pulls" && exists, strings.HasSuffix(at, "/git/refs") && exists:
			answer(422, o{"message": "exists"})
		case at == "GET /repos/danduma/kami-plugins/pulls":
			answer(200, []o{{"html_url": "https://github.com/danduma/kami-plugins/pull/3", "number": 3}})
		case at == "POST /repos/danduma/kami-plugins/pulls":
			answer(201, o{"html_url": "https://github.com/danduma/kami-plugins/pull/3"})
		default:
			answer(201, o{"sha": "new"})
		}
	})
	call := func(method, path, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		f.Handler().ServeHTTP(w, httptest.NewRequest(method, Path+"/plugins/"+path, strings.NewReader(body)))
		return w
	}
	if w := call("GET", "missing/publication", ""); w.Code != 404 {
		t.Errorf("a plugin that is not there: %d", w.Code)
	}
	if w := call("GET", "ledger/publication?publisher=Mia", ""); w.Code != 200 || strings.Contains(w.Body.String(), `"account"`) || !strings.Contains(w.Body.String(), "issues/new?") {
		t.Errorf("without GitHub: %s", w.Body)
	}
	press := `{"publisher":"Mia","digest":"d1"}`
	if w := call("POST", "ledger/publication", press); w.Code != 400 {
		t.Errorf("published without GitHub: %d", w.Code)
	}
	github, err := f.Add(t.Context(), Input{Service: "github", Method: Token, Values: map[string]string{"token": "ghp_secret"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, found, _ := f.publishes(); found {
		t.Error("an account that Kami may only read would publish")
	}
	access := "ask"
	if _, err = f.Update(t.Context(), github.ID, Input{Access: &access}); err != nil {
		t.Fatal(err)
	}
	if w := call("GET", "ledger/publication", ""); !strings.Contains(w.Body.String(), `"account":"mia"`) || strings.Contains(w.Body.String(), "ghp_secret") {
		t.Errorf("with GitHub: %s", w.Body)
	}
	if !slices.Contains(private, accountplugins.Private{Secret: true, Value: "ghp_secret"}) || !slices.Contains(private, accountplugins.Private{Value: "mia"}) {
		t.Errorf("looked for %v", private)
	}
	if w := call("POST", "ledger/publication", `{"publisher":"Mia","digest":"d0"}`); w.Code != 400 {
		t.Errorf("published something the owner has not seen: %d", w.Code)
	}

	w := call("POST", "ledger/publication", press)
	if w.Code != 201 || !strings.Contains(w.Body.String(), "/pull/3") {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	tree, _ := json.Marshal(bodies["POST /repos/mia/kami-plugins/git/trees"])
	if !strings.Contains(string(tree), `{"mode":"100644","path":"community/ledger/old.mjs","sha":null,"type":"blob"}`) || strings.Contains(string(tree), "other") {
		t.Errorf("tree %s", tree)
	}
	if author, _ := json.Marshal(bodies["POST /repos/mia/kami-plugins/git/commits"]["author"]); string(author) != `{"email":"7+mia@users.noreply.github.com","name":"mia"}` {
		t.Errorf("author %s", author)
	}
	if head := bodies["POST /repos/danduma/kami-plugins/pulls"]["head"]; head != "mia:plugin/ledger" {
		t.Errorf("head %v", head)
	}

	// A second time, by somebody who may write in the catalogue.
	push, exists = true, true
	if w := call("POST", "ledger/publication", press); w.Code != 201 || bodies["PATCH /repos/danduma/kami-plugins/pulls/3"]["title"] != "Plugin Ledger 1.0.0" || bodies["PATCH /repos/danduma/kami-plugins/git/refs/heads/plugin/ledger"]["force"] != true {
		t.Errorf("again: %d %s", w.Code, w.Body)
	}
	push, status = false, 403
	if w := call("POST", "ledger/publication", press); w.Code != 400 || !strings.Contains(w.Body.String(), "public_repo") {
		t.Errorf("a token that may not: %d %s", w.Code, w.Body)
	}

	w = call("GET", "ledger/publication/file", "")
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil || len(z.File) != 2 || z.File[1].Name != "ledger/main.mjs" {
		t.Fatalf("file: %v", err)
	}
	r, _ := z.File[1].Open()
	if data, _ := io.ReadAll(r); string(data) != "x" {
		t.Errorf("file has %q", data)
	}
}
