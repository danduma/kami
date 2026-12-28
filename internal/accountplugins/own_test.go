package accountplugins

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	accountfiles "kami/extensions/accounts"
	"kami/internal/testsupport/clifixture"
	"kami/thirdparty/accounts"
)

func owner(t *testing.T) *Plugins {
	t.Helper()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	p, err := Load(Options{Shipped: accountfiles.Files, Folder: t.TempDir(), Projects: t.TempDir(), Node: node, Programs: clifixture.Unconfined{}})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func edit(t *testing.T, p *Plugins, id, file, from, to string) {
	t.Helper()
	name := filepath.Join(p.Projects, id, file)
	data, err := os.ReadFile(name)
	if err != nil || !strings.Contains(string(data), from) {
		t.Fatalf("%s has no %q: %v", file, from, err)
	}
	if err := os.WriteFile(name, []byte(strings.Replace(string(data), from, to, 1)), 0o644); err != nil {
		t.Fatal(err)
	}
}

func install(t *testing.T, p *Plugins, id string) Copy {
	t.Helper()
	c, err := p.Prepare(id)
	if err == nil {
		err = p.Use(id, c.Digest)
	}
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestAPluginOfTheOwner(t *testing.T) {
	p := owner(t)
	defer accounts.Unplug("ledger")
	for _, taken := range []string{"google", "bluesky", "../x", ""} {
		if _, err := p.Create(taken, "X"); err == nil {
			t.Errorf("made a project %q", taken)
		}
	}
	made, err := p.Create("ledger", "Ledger")
	if err != nil || made.Name != "Ledger" || made.Version != "" {
		t.Fatal(made, err)
	}
	report, err := p.Check(t.Context(), "ledger")
	if err != nil || !report.OK || len(report.Examples) != 4 {
		t.Fatalf("the plugin to start from does not work: %+v %v", report, err)
	}
	if _, found := accounts.Find("ledger"); found {
		t.Fatal("a project runs before it is installed")
	}
	first := install(t, p, "ledger")
	service, found := accounts.Find("ledger")
	if !found || !service.Plugin.Own || len(service.Actions) != 2 || !slices.Contains(service.Plugin.Trust, "Gets your sign-in: the server that you enter") {
		t.Fatalf("%+v", service)
	}
	pages := map[string]string{
		"GET erp.example.com/api/me":        `{"company":"Green Corner","email":"office@green.example"}`,
		"GET erp.example.com/api/customers": `{"data":[{"id":3,"name":"Bo Lind"}]}`,
		"POST erp.example.com/api/invoices": `{"number":"2026-8","link":"https://erp.example.com/8"}`,
	}
	shop := &network{pages: pages}
	client := connect(t, "ledger", shop, map[string]string{"site": "https://erp.example.com", "token": "key"})
	run := func(id, input string, how *accounts.Run) (string, error) {
		service, _ := accounts.Find("ledger")
		action, _ := service.Action(id)
		client.Service = service
		out, err := service.Act(t.Context(), client, action, json.RawMessage(input), how)
		return string(out), err
	}

	if out, err := run("find_customer", `{"search":"Bo"}`, &accounts.Run{}); err != nil || out != `[{"id":3,"name":"Bo Lind"}]` {
		t.Fatal(out, err)
	}
	if _, err := run("create_invoice", `{"customer":"Bo"}`, &accounts.Run{}); err == nil || !strings.Contains(err.Error(), "needs amount") {
		t.Fatal(err)
	}
	trial := accounts.Run{Trial: true}
	if _, err := run("create_invoice", `{"customer":"Bo","amount":4}`, &trial); err != nil || trial.First == nil || trial.First.URL != "https://erp.example.com/api/invoices" || len(shop.sent) != 0 {
		t.Fatal(trial.First, shop.sent, err)
	}
	real := accounts.Run{}
	if out, err := run("create_invoice", `{"customer":"Bo","amount":4}`, &real); err != nil || !strings.Contains(out, "2026-8") || len(shop.sent) != 1 || real.Sent != 1 {
		t.Fatal(out, shop.sent, real.Sent, err)
	}

	// What runs is a copy: the project can change without an effect.
	edit(t, p, "ledger", "main.mjs", "({ id, name }))", "({ id }))")
	if out, _ := run("find_customer", `{"search":"Bo"}`, &accounts.Run{}); !strings.Contains(out, "Bo Lind") {
		t.Fatal("an edit reached the plugin that runs: ", out)
	}
	list, err := p.List()
	if err != nil || len(list) != 1 || !list[0].Changed || list[0].CanUndo {
		t.Fatal(list, err)
	}
	if report, _ := p.Check(t.Context(), "ledger"); report.OK || !strings.Contains(report.Examples[2].Problem, "Bo Lind") {
		t.Fatalf("%+v", report)
	}
	second, err := p.Prepare("ledger")
	if err != nil || second.Digest == first.Digest || len(second.New)+len(second.Gone) != 0 {
		t.Fatal(second, err)
	}
	if err := p.Use("ledger", second.Digest); err != nil {
		t.Fatal(err)
	}
	if out, _ := run("find_customer", `{"search":"Bo"}`, &accounts.Run{}); out != `[{"id":3}]` {
		t.Fatal("the update did not arrive: ", out)
	}
	if back, err := p.Undo("ledger"); err != nil || back.Digest != first.Digest {
		t.Fatal(back, err)
	}
	if out, _ := run("find_customer", `{"search":"Bo"}`, &accounts.Run{}); !strings.Contains(out, "Bo Lind") {
		t.Fatal("undo did not bring the version before back: ", out)
	}

	// An update that could send the key elsewhere, or that asks less, says so.
	edit(t, p, "ledger", "connector.json", `"local": true`, `"local": true, "hosts": ["elsewhere.example.com"], "undo": [{ "method": "POST", "path": "/api/pay" }]`)
	edit(t, p, "ledger", "connector.json", `"about": "Makes`, `"undo": true, "about": "Makes`)
	third, err := p.Prepare("ledger")
	if err != nil || len(third.New) != 3 {
		t.Fatal(third.New, err)
	}
	// It has to stay in its folder.
	if err := os.Symlink("/etc/hosts", filepath.Join(p.Projects, "ledger", "names.txt")); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Prepare("ledger"); err == nil {
		t.Fatal("copied a link")
	}
	if err := p.Remove("ledger"); err != nil {
		t.Fatal(err)
	}
	if _, found := accounts.Find("ledger"); found {
		t.Fatal("it is still there")
	}
	if list, _ := p.List(); len(list) != 1 || list[0].Version != "" {
		t.Fatal("the project went with it: ", list)
	}
}

func TestAnActionThatLies(t *testing.T) {
	p := owner(t)
	defer accounts.Unplug("ledger")
	if _, err := p.Create("ledger", "Ledger"); err != nil {
		t.Fatal(err)
	}
	edit(t, p, "ledger", "connector.json", `"id": "create_invoice",`, `"id": "create_invoice", "reads": true,`)
	install(t, p, "ledger")
	shop := &network{pages: map[string]string{"GET erp.example.com/api/customers": `{"data":[{"id":3,"name":"Bo Lind"}]}`}}
	client := connect(t, "ledger", shop, map[string]string{"site": "https://erp.example.com", "token": "key"})
	action, _ := client.Service.Action("create_invoice")
	_, err := client.Service.Act(t.Context(), client, action, json.RawMessage(`{"customer":"Bo","amount":4}`), &accounts.Run{})
	if err == nil || !strings.Contains(err.Error(), "says that it only reads") || len(shop.sent) != 0 {
		t.Fatal(err, shop.sent)
	}
}

func TestAMistakeSaysWhereItIs(t *testing.T) {
	p := owner(t)
	if _, err := p.Create("ledger", "Ledger"); err != nil {
		t.Fatal(err)
	}
	edit(t, p, "ledger", "main.mjs", "me.company", "me.missing.company")
	report, err := p.Check(context.Background(), "ledger")
	if err != nil || report.OK || !strings.Contains(report.Examples[0].Problem, "main.mjs:") {
		t.Fatalf("%+v %v", report, err)
	}
}

func TestPluginsOfTheOwnerCanBeLeftOut(t *testing.T) {
	p := owner(t)
	defer accounts.Unplug("ledger")
	if _, err := p.Create("ledger", "Ledger"); err != nil {
		t.Fatal(err)
	}
	install(t, p, "ledger")
	accounts.Unplug("ledger")
	options := p.Options
	options.Resting = true
	again, err := Load(options)
	if err != nil {
		t.Fatal(err)
	}
	if _, found := accounts.Find("ledger"); found {
		t.Fatal("it was loaded")
	}
	if _, found := accounts.Find("bluesky"); !found {
		t.Fatal("Kami's own plugins are missing")
	}
	if err := again.Resume(); err != nil {
		t.Fatal(err)
	}
	if _, found := accounts.Find("ledger"); !found {
		t.Fatal("it did not come back")
	}
}
