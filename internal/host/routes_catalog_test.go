package host

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/modelsettings"
	"kami/internal/sessionmeta"
)

var routesNow = time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)

func routeAccount(cli cliagents.CLI, id string, quota driver.Quota) cliagents.AccountStatus {
	return cliagents.AccountStatus{Account: cliagents.Account{ID: id, CLI: cli, Name: id, Enabled: true, Source: cliagents.SignedIn, Login: &cliagents.Login{Plan: "max"}},
		SignedIn: true, Quota: quota, Models: []driver.Model{{ID: "default", Name: "Default", Default: true, Efforts: []string{"low", "high"}}}}
}

var routeInstalled = map[cliagents.CLI]cliagents.Installed{cliagents.Claude: {Version: "2.1.400"}, cliagents.Codex: {Version: "0.190.0"}}

func TestRoutesCatalogKeepsExistingChatsNativeAndNewOnesInherit(t *testing.T) {
	s, _ := hostTestAccount(t)
	ctx := context.Background()
	old, fresh := uuid.NewString(), uuid.NewString()
	if !s.Snapshot().Routes.IsZero() {
		t.Fatal("a new account has routes")
	}
	before := s.Snapshot()
	if err := s.InheritRoute(ctx, old); err != nil {
		t.Fatal(err)
	}
	if got := s.Snapshot(); !got.ChatRoute(old).Native() || len(got.Routes.Chats) != 0 {
		t.Fatalf("a native default wrote a chat route: %+v", got.Routes)
	}
	_ = before
	claude := accountsettings.Route{Engine: accountsettings.CLIEngine, CLI: "claude", Account: "home"}
	if err := s.Update(ctx, func(d *accountsettings.Data) error { d.Routes.Default = claude; return nil }); err != nil {
		t.Fatal(err)
	}
	if !s.Snapshot().ChatRoute(old).Native() {
		t.Fatal("an existing chat left native when the default changed")
	}
	if err := s.InheritRoute(ctx, fresh); err != nil {
		t.Fatal(err)
	}
	if got := s.Snapshot().ChatRoute(fresh); got != claude {
		t.Fatalf("a new chat got %+v", got)
	}
	// The override survives a change of the default.
	if err := s.Update(ctx, func(d *accountsettings.Data) error { d.Routes.Default = accountsettings.Route{}; return nil }); err != nil {
		t.Fatal(err)
	}
	if got := s.Snapshot().ChatRoute(fresh); got != claude {
		t.Fatalf("an override followed the default: %+v", got)
	}
	if err := s.SetChatRoute(ctx, fresh, accountsettings.Route{}); err != nil || !s.Snapshot().ChatRoute(fresh).Native() {
		t.Fatalf("a chat did not return to native: %v", err)
	}
	if err := s.SetChatRoute(ctx, fresh, accountsettings.Route{Engine: "robot"}); err == nil {
		t.Fatal("an unknown engine was accepted")
	}
}

func TestRoutesCatalogRanksSubscriptionsFirstWithUnknownQuota(t *testing.T) {
	catalog := modelsettings.Catalog{DefaultEndpointID: "keys", Endpoints: map[string]modelsettings.Endpoint{
		"keys": {Protocol: modelsettings.AnthropicMessages, Name: "Anthropic", BaseURL: "https://api.anthropic.com", APIKey: "sk-secret", Models: []string{"claude-opus-5-6"}}}}
	// A subscription that has reported no quota yet is still ready.
	choices := cliagents.Choices([]cliagents.AccountStatus{
		routeAccount(cliagents.Codex, "work", driver.Quota{Known: true, Windows: []driver.Window{{Name: "5h", UsedPercent: 100, ResetsAt: routesNow.Add(time.Hour)}}, CheckedAt: routesNow}),
		routeAccount(cliagents.Claude, "home", driver.Quota{}),
	}, routeInstalled, false, routesNow)
	view := routesView(accountsettings.Data{}, catalog, choices, "", nil)
	if len(view.Options) != 3 {
		t.Fatalf("got %d options", len(view.Options))
	}
	first, second, last := view.Options[0], view.Options[1], view.Options[2]
	if first.ID != "cli:home" || first.Rank != 1 || first.Billing != "subscription" || first.Health != "ready" {
		t.Fatalf("first is %+v", first)
	}
	if second.ID != "native:keys" || second.Rank != 2 || !second.Charges {
		t.Fatalf("second is %+v", second)
	}
	if last.ID != "cli:work" || last.Rank != 0 || last.Health != "used_up" || last.ResetsAt.IsZero() {
		t.Fatalf("a used-up account was ranked: %+v", last)
	}
	raw, _ := json.Marshal(view)
	if strings.Contains(string(raw), "sk-secret") {
		t.Fatal("the catalog carries a key")
	}
	if first.Capabilities.Transport.Images != cliagents.Supported || first.Capabilities.Transport.Interaction != cliagents.Unsupported {
		t.Fatalf("capabilities %+v", first.Capabilities)
	}
	if short := view.Short(5); !strings.Contains(short, "1. cli:home") || strings.Contains(short, "cli:work") {
		t.Fatalf("short list %q", short)
	}
	// Turning off API charges removes the native route from the choices.
	paid := routesView(accountsettings.Data{Routes: accountsettings.Routes{Preferences: accountsettings.Preferences{Cost: "subscription_only"}}}, catalog, choices, "", nil)
	for _, o := range paid.Options {
		if o.ID == "native:keys" && (o.Allowed || o.Rank != 0) {
			t.Fatalf("a charging route stayed allowed: %+v", o)
		}
	}
	// An excluded vendor gets no context.
	excluded := routesView(accountsettings.Data{Routes: accountsettings.Routes{Preferences: accountsettings.Preferences{Excluded: []string{"anthropic"}}}}, catalog, choices, "", nil)
	for _, o := range excluded.Options {
		if o.Vendor == "anthropic" && o.Rank != 0 {
			t.Fatalf("an excluded vendor is eligible: %+v", o)
		}
	}
}

func TestRoutesCatalogKeepsPreferenceApartFromActive(t *testing.T) {
	chat := uuid.NewString()
	home := accountsettings.Route{Engine: accountsettings.CLIEngine, CLI: "claude", Account: "home"}
	data := accountsettings.Data{Routes: accountsettings.Routes{Chats: map[string]accountsettings.Route{chat: home},
		Alternatives: []accountsettings.Route{home, {Engine: accountsettings.CLIEngine, CLI: "codex"}}}}
	choices := cliagents.Choices([]cliagents.AccountStatus{
		routeAccount(cliagents.Claude, "home", driver.Quota{Known: true, Blocked: true, CheckedAt: routesNow}),
		routeAccount(cliagents.Codex, "work", driver.Quota{}),
	}, routeInstalled, false, routesNow)
	binding := &sessionmeta.Binding{Active: "cli:codex/work", Reason: "Claude Code \"home\" is used up"}
	view := routesView(data, modelsettings.Catalog{}, choices, chat, binding)
	if view.Chat.Preferred != home || view.Chat.Active != "cli:codex/work" || view.Chat.Reason == "" {
		t.Fatalf("chat route %+v", view.Chat)
	}
	eligible := view.Eligible(home, false)
	if len(eligible) != 1 || eligible[0].ID != "cli:work" {
		t.Fatalf("eligible %+v", eligible)
	}
	if fixed := view.Eligible(home, true); len(fixed) != 0 {
		t.Fatalf("a fixed route fell back: %+v", fixed)
	}
	// The filtered catalog answers a capability question without guessing.
	if images := view.Filter("", "", "images", true); len(images.Options) != 1 {
		t.Fatalf("images %+v", images.Options)
	}
}

func TestRoutesCatalogBindingPersistsInSessionMetadata(t *testing.T) {
	store := &sessionmeta.Store{Root: t.TempDir()}
	chat := uuid.NewString()
	if err := store.UpdateBinding(chat, func(b *sessionmeta.Binding) error {
		b.Active = "cli:claude/home"
		b.Engines = map[string]sessionmeta.EngineState{"cli:claude/home": {Synced: 4}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	record, err := store.Read(chat)
	if err != nil || record.Binding == nil || record.Binding.Engines["cli:claude/home"].Synced != 4 || record.OwnerScope != "personal" {
		t.Fatalf("record %+v %v", record, err)
	}
	if err := store.UpdateBinding(chat, func(b *sessionmeta.Binding) error { *b = sessionmeta.Binding{}; return nil }); err != nil {
		t.Fatal(err)
	}
	if record, _ := store.Read(chat); record.Binding != nil {
		t.Fatal("an empty binding stayed")
	}
}
