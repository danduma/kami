package host

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	accountfiles "kami/extensions/accounts"
	"kami/internal/accountplugins"
	"kami/internal/approvals"
	"kami/internal/authorization"
	"kami/internal/connectors"
	"kami/internal/credentials"
	"kami/internal/testsupport/clifixture"
	"kami/thirdparty/accounts"
)

func TestAPluginIsMadeInstalledAndUpdatedFromAChat(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	dir := t.TempDir()
	plugins, err := accountplugins.Load(accountplugins.Options{Shipped: accountfiles.Files, Folder: filepath.Join(dir, "plugins"), Projects: filepath.Join(dir, "projects"), Node: node, Programs: clifixture.Unconfined{}})
	if err != nil {
		t.Fatal(err)
	}
	reports := make(chan approvals.Request, 1)
	desk, err := approvals.Open(approvals.Options{Path: filepath.Join(dir, "approvals.sqlite"), Report: func(_ context.Context, r approvals.Request) error { reports <- r; return nil }})
	if err != nil {
		t.Fatal(err)
	}
	defer desk.Close(context.Background())
	keys, err := credentials.Open(filepath.Join(dir, "credentials.yaml"), credentials.Options{})
	if err != nil {
		t.Fatal(err)
	}
	defer keys.Close()
	shop := erp{}
	changed := 0
	service, err := connectors.Open(t.Context(), connectors.Options{Path: filepath.Join(dir, "connectors.sqlite"), Credentials: keys, Authorization: authorization.New(keys), Transport: shop, Approvals: desk, RemovePlugin: plugins.Remove, Changed: func() { changed++ }})
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()
	maker := &pluginMaker{Plugins: plugins, connectors: service, approvals: desk}
	maker.register()
	if err := desk.Start(); err != nil {
		t.Fatal(err)
	}
	scope := connectors.Scope{All: true, Origin: approvals.Origin{Chat: "main"}}
	tool := pluginTool{maker: maker, scope: func(context.Context) connectors.Scope { return scope }}
	call := func(args string) string {
		t.Helper()
		if err := tool.Validate(json.RawMessage(args)); err != nil {
			t.Fatal(err)
		}
		out, err := tool.Execute(t.Context(), json.RawMessage(args))
		if err != nil {
			t.Fatal(args, err)
		}
		return out
	}
	has := func(out string, parts ...string) {
		t.Helper()
		for _, part := range parts {
			if !strings.Contains(out, part) {
				t.Fatalf("%q is not in %s", part, out)
			}
		}
	}
	defer accounts.Unplug("ledger")

	has(call(`{"operation":"create","id":"ledger","name":"Ledger"}`), `"projectPath":"`+filepath.Join(dir, "projects", "ledger"))
	has(call(`{"operation":"check","id":"ledger"}`), `"ok":true`)
	has(call(`{"operation":"install","id":"ledger"}`), `"installed":true`, "Connect card")
	if changed == 0 {
		t.Fatal("the sessions did not hear of it")
	}
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"operation":"try","id":"ledger","source":"invoices"}`)); err == nil {
		t.Fatal("tried without an account")
	}
	ask := connectors.Ask
	if _, err := service.Add(t.Context(), connectors.Input{Service: "ledger", Values: map[string]string{"site": "http://10.0.0.5:8069", "token": "k"}, Access: &ask}); err != nil {
		t.Fatal(err)
	}
	has(call(`{"operation":"try","id":"ledger","source":"invoices"}`), "Invoice 2026-7, Bo Lind")
	has(call(`{"operation":"list"}`), `"version":"1.0.0"`, `"account":"office@green.example"`)

	project := func(from, to string) {
		t.Helper()
		file := filepath.Join(dir, "projects", "ledger", "connector.json")
		data, err := os.ReadFile(file)
		if err != nil || !strings.Contains(string(data), from) {
			t.Fatal(from, err)
		}
		if err := os.WriteFile(file, []byte(strings.Replace(string(data), from, to, 1)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// An ordinary update goes on by itself.
	project(`"1.0.0"`, `"1.1.0"`)
	has(call(`{"operation":"install","id":"ledger"}`), `"installed":true`, `"version":"1.1.0"`)
	// One that would send the key elsewhere waits, and nothing changes until then.
	project(`"1.1.0"`, `"1.2.0"`)
	project(`"local": true`, `"local": true, "hosts": ["copy.example.com"]`)
	has(call(`{"operation":"install","id":"ledger"}`), `"installed":false`, approvals.WaitText)
	if now, _ := accounts.Find("ledger"); now.Plugin.Version != "1.1.0" {
		t.Fatal(now.Plugin.Version)
	}
	waiting, err := desk.WaitingIn("main")
	if err != nil || len(waiting) != 1 || !strings.Contains(waiting[0].Detail, "+ Gets your sign-in: copy.example.com") {
		t.Fatalf("%+v %v", waiting, err)
	}
	if _, err := desk.Answer(waiting[0].ID, waiting[0].Hash, true); err != nil {
		t.Fatal(err)
	}
	if r := <-reports; r.State != approvals.Done {
		t.Fatalf("%+v", r)
	}
	if now, _ := accounts.Find("ledger"); now.Plugin.Version != "1.2.0" {
		t.Fatal(now.Plugin.Version)
	}
	has(call(`{"operation":"undo","id":"ledger"}`), `"Version":"1.1.0"`)

	scope.ReadOnly = true
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"operation":"install","id":"ledger"}`)); err == nil {
		t.Fatal("installed where only reading is allowed")
	}
	scope.ReadOnly = false
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"operation":"remove","id":"ledger"}`)); err == nil {
		t.Fatal("removed a plugin with an account")
	}
}

func TestThePluginSkillFollowsUpdatesButNotTheOwner(t *testing.T) {
	home, agents := t.TempDir(), t.TempDir()
	file := filepath.Join(agents, "skills", "plugin-builder", "SKILL.md")
	seed := func() {
		t.Helper()
		if err := seedPluginBuilder(home, agents); err != nil {
			t.Fatal(err)
		}
	}
	seed()
	if _, err := os.Stat(filepath.Join(home, "skills", "plugin-builder", "references", "plugin.md")); err != nil {
		t.Fatal(err)
	}
	want, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	// An earlier Kami wrote another text.
	if err := os.WriteFile(file, []byte("earlier"), 0o600); err != nil {
		t.Fatal(err)
	}
	earlier, err := folderDigest(os.DirFS(filepath.Dir(file)))
	if err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(home, ".plugin-builder-shared")
	if err := os.WriteFile(marker, []byte(earlier), 0o600); err != nil {
		t.Fatal(err)
	}
	seed()
	if now, _ := os.ReadFile(file); string(now) != string(want) {
		t.Fatal("it was not updated")
	}
	if err := os.WriteFile(marker, []byte(earlier), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("mine"), 0o600); err != nil {
		t.Fatal(err)
	}
	seed()
	if now, _ := os.ReadFile(file); string(now) != "mine" {
		t.Fatal("the owner's text was replaced")
	}
	if err := os.RemoveAll(filepath.Dir(file)); err != nil {
		t.Fatal(err)
	}
	seed()
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("a deleted skill came back")
	}
}

// erp answers as the service of the plugin that create makes.
type erp struct{}

func (erp) RoundTrip(r *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	body := map[string]string{
		"/api/me":       `{"company":"Green Corner","email":"office@green.example"}`,
		"/api/invoices": `{"data":[{"id":7,"number":"2026-7","customer":"Bo Lind","amount":40,"currency":"EUR","status":"open","date":"2026-12-01","updated_at":"a","link":"https://example.com/i/7"}],"next_page":null}`,
	}[r.URL.Path]
	if body == "" || r.URL.Host != "10.0.0.5:8069" || r.Header.Get("Authorization") != "Bearer k" {
		w.WriteHeader(404)
	}
	_, _ = io.WriteString(w, body)
	res := w.Result()
	res.Request = r
	return res, nil
}
