package host

import (
	"context"
	"testing"

	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/modelsettings"
)

func TestTheFirstAIAnswersTheChats(t *testing.T) {
	var accounts []cliagents.AccountStatus
	var told []string
	settings, _ := hostTestAccount(t)
	c := newHostConversations(settings, nil, func() *hostCLIAgents { return nil }, nil, func(name string, _ any) { told = append(told, name) }, nil)
	c.catalog.cli = func() []cliagents.Choice { return cliagents.Choices(accounts, routeInstalled, false, routesNow) }
	ctx := context.Background()
	if err := settings.SetChatRoute(ctx, "chosen", codexWork); err != nil {
		t.Fatal(err)
	}

	// An account that is only for channels never comes to the chats.
	if err := c.useFirst(ctx, "home", []string{"main"}); err != nil || !settings.RouteSnapshot().Default.IsZero() {
		t.Fatal("an unknown account was used", err)
	}
	accounts = append(accounts, routeAccount(cliagents.Claude, "home", driver.Quota{}))
	if err := c.useFirst(ctx, "home", []string{"main", "topic", "chosen"}); err != nil {
		t.Fatal(err)
	}
	routes := settings.RouteSnapshot()
	if routes.Default != claudeHome || routes.Chats["main"] != claudeHome || routes.Chats["topic"] != claudeHome || routes.Chats["chosen"] != codexWork || len(told) != 1 {
		t.Fatalf("%+v, told %v", routes, told)
	}
	// The second one leaves it so.
	accounts = append(accounts, routeAccount(cliagents.Codex, "work", driver.Quota{}))
	if err := c.useFirst(ctx, "work", []string{"main"}); err != nil || settings.RouteSnapshot().Default != claudeHome || len(told) != 1 {
		t.Fatalf("%+v %v", settings.RouteSnapshot(), err)
	}
}

func TestAnAccountDoesNotReplaceWhatAnswersAlready(t *testing.T) {
	both := []cliagents.AccountStatus{routeAccount(cliagents.Claude, "home", driver.Quota{}), routeAccount(cliagents.Codex, "work", driver.Quota{})}
	for name, test := range map[string]struct {
		accounts []cliagents.AccountStatus
		native   bool
	}{"a model": {both[:1], true}, "another account": {both, false}} {
		settings, _ := hostTestAccount(t)
		if test.native {
			addModel(t, settings)
		}
		c := newHostConversations(settings, nil, func() *hostCLIAgents { return nil }, nil, nil, nil)
		c.catalog.cli = func() []cliagents.Choice { return cliagents.Choices(test.accounts, routeInstalled, false, routesNow) }
		if err := c.useFirst(context.Background(), "home", []string{"main"}); err != nil {
			t.Fatal(name, err)
		}
		if routes := settings.RouteSnapshot(); !routes.Default.IsZero() || len(routes.Chats) != 0 {
			t.Errorf("%s: %+v", name, routes)
		}
	}
}

func addModel(t *testing.T, settings *accountsettings.Store) {
	t.Helper()
	if err := settings.ChangeModels(context.Background(), func(s *modelsettings.Snapshot) error {
		s.Catalog = modelsettings.Catalog{DefaultEndpointID: "one", Endpoints: map[string]modelsettings.Endpoint{
			"one": {Protocol: modelsettings.Responses, Name: "One", BaseURL: "https://models.example/v1", APIKey: "key", Models: []string{"writer"}}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
