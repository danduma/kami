package connectors

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/thirdparty/accounts"
)

func TestWebsiteCard(t *testing.T) {
	t.Setenv("KAMI_CONNECTOR_KEY_FILE", "")
	const secret = "synthetic_website_key"
	const host = "api.example.org"
	f := newFixture(t)
	ctx := t.Context()
	resumes := 0
	f.options.Chat = &ChatOptions{Resolve: func(context.Context, string, string) (ChatRequest, error) {
		return ChatRequest{Service: host, Continuation: "Check my queue"}, nil
	}, Resume: func(_ context.Context, _, _, text string) error {
		resumes++
		if strings.Contains(text, secret) || !strings.Contains(text, "Check my queue") {
			t.Error("wrong continuation")
		}
		return nil
	}}
	flow, err := f.StartChat(ctx, "owner", "card")
	if err != nil || flow.Step != "credentials" {
		t.Fatal(flow, err)
	}
	check := ChatCheck{Step: "credentials", Values: map[string]string{"auth": "bearer", "key": secret, "host": "other.example.org"}}
	if _, err = f.CheckChat(ctx, "owner", "card", check); err == nil {
		t.Fatal("host substitution")
	}
	check.Values["host"] = host
	for range 2 {
		flow, err = f.CheckChat(ctx, "owner", "card", check)
		if err != nil || flow.Status != "completed" || resumes != 1 {
			t.Fatal(flow, resumes, err)
		}
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
	files, _ := os.ReadDir(f.dir)
	for _, file := range files {
		if file.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(f.dir, file.Name()))
		if err != nil || bytes.Contains(data, []byte(secret)) {
			t.Fatal(file.Name(), err)
		}
	}
	f.open(t)
	list, err := f.List()
	if err != nil || len(list) != 1 || list[0].Access != Ask || len(f.Environment()) > 0 {
		t.Fatal(list, err)
	}
	c := list[0]
	bad := c
	bad.Service = "other.example.org"
	if _, err = f.websiteKey(bad); err == nil {
		t.Fatal("ciphertext not bound to domain")
	}
	yes := true
	if _, err = f.Update(ctx, c.ID, Input{Shell: &yes}); err == nil {
		t.Fatal("shell export")
	}
	calls := 0
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Authorization") != "Bearer "+secret || r.URL.Host != host {
			t.Error("missing or misplaced authorization")
		}
		w.Header().Set("Location", "https://elsewhere.example.org/"+secret)
		switch r.URL.Path {
		case "/echo":
			fmt.Fprint(w, `{"value":"synthetic_website_\u006bey"}`)
		case "/redirect":
			w.WriteHeader(307)
		case "/error":
			http.Error(w, secret, 400)
		default:
			fmt.Fprint(w, `{"count":3}`)
		}
	})
	api := apiTool{tool{service: f.Service, scope: Scope{All: true}}}
	if !strings.Contains(api.Spec().Description, host) {
		t.Fatal("undiscoverable website")
	}
	run := func(method, address string) (string, error) {
		raw, _ := json.Marshal(apiArgs{Connection: c.ID, Method: method, URL: address})
		return api.Execute(ctx, raw)
	}
	for _, address := range []string{"http://" + host, "https://" + host + ".example.org", "https://user@" + host, "https://" + host + ":443", "https://127.0.0.1"} {
		if _, err := run("GET", address); err == nil {
			t.Error(address)
		}
	}
	if _, err := run("POST", "https://"+host); err == nil {
		t.Fatal("unapproved change")
	}
	api.scope.All = false
	if _, err := run("GET", "https://"+host); err == nil || calls != 0 {
		t.Fatal("out of scope call")
	}
	api.scope.All = true
	for _, path := range []string{"/queue", "/echo", "/redirect", "/error"} {
		text, err := run("GET", "https://"+host+path)
		if path == "/queue" && !strings.Contains(text, `"count":3`) || path == "/echo" && !strings.Contains(text, "withheld") || strings.Contains(fmt.Sprint(text, err), secret) {
			t.Error("unsafe or missing answer", path)
		}
	}
	if calls != 4 {
		t.Fatal("unexpected requests", calls)
	}
	if err = f.Remove(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = f.websiteKey(c); err == nil {
		t.Error("key survived disconnect")
	}
}

func TestWebsiteDomains(t *testing.T) {
	for _, host := range []string{"localhost", "127.0.0.1", "https://example.org", "host.example/path", "A.example", "user@host.example", "a..example", "a.example.", "a.example:8080"} {
		if accounts.Website(host) {
			t.Error(host)
		}
	}
}

func TestWebsiteMountedKey(t *testing.T) {
	f := newFixture(t)
	path := filepath.Join(t.TempDir(), "mounted")
	t.Setenv("KAMI_CONNECTOR_KEY_FILE", path)
	const host = "api.example.org"
	values := map[string]string{"auth": "x-api-key", "host": host, "key": "synthetic-key"}
	if _, err := f.addWebsite(host, values); err == nil {
		t.Fatal("missing external key must not fall back")
	}
	if err := os.WriteFile(path, bytes.Repeat([]byte{7}, 32), 0600); err != nil {
		t.Fatal(err)
	}
	c, err := f.addWebsite(host, values)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, ".website-key.token")); !os.IsNotExist(err) {
		t.Error("unexpected local key")
	}
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != values["key"] || r.Header.Get("Authorization") != "" {
			t.Error("wrong header")
		}
		w.WriteHeader(204)
	})
	in := accounts.Request{Method: "GET", URL: "https://" + host}
	if text, err := f.callWebsite(t.Context(), c, in); err != nil || text != "HTTP 204" {
		t.Fatal(text, err)
	}
	if err := os.WriteFile(path, bytes.Repeat([]byte{9}, 32), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.callWebsite(t.Context(), c, in); err == nil {
		t.Fatal("wrong decryption key accepted")
	}
}

func TestWebsiteChangeWaitsForOwner(t *testing.T) {
	t.Setenv("KAMI_CONNECTOR_KEY_FILE", "")
	d := newDesk(t)
	const host = "api.example.org"
	const key = "synthetic-key-for-approval"
	_, err := d.addWebsite(host, map[string]string{"auth": "bearer", "key": key, "host": host})
	if err != nil {
		t.Fatal(err)
	}
	r := d.ask(t, mine("owner"), `{"connection":"website","method":"POST","url":"https://api.example.org/tasks","body":{"task":1},"reason":"Claim the task"}`)
	if bytes.Contains(r.Payload, []byte(key)) || !strings.Contains(r.Detail, host) {
		t.Fatal("unsafe approval")
	}
	d.allow(t, r)
	out := d.reported(t, approvals.Done)
	if !strings.Contains(out.Outcome, "HTTP 200") || len(d.sent()) != 1 {
		t.Error("expected a single approved change")
	}
}
