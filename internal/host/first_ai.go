package host

import (
	"context"
	"log/slog"

	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/modelsettings"
	"kami/internal/topics"
)

// takeFirst hears of accounts that were signed in, until ctx ends. The first AI that an owner
// adds becomes the one that answers. An account that is added later helps out, and does larger
// work.
func (c *hostConversations) takeFirst(ctx context.Context, signedIn <-chan cliagents.SignInAttempt, chats func() []string) {
	for {
		select {
		case <-ctx.Done():
			return
		case done := <-signedIn:
			if err := c.useFirst(ctx, done.AccountID, chats()); err != nil && ctx.Err() == nil {
				slog.Warn("use the first AI for the chats", "account", done.AccountID, "error", err) // They find it as a fallback.
			}
		}
	}
}

// useFirst makes the account the choice for new chats, and for these where nobody chose
// another. It leaves everything alone if there is an AI already, or a choice.
func (c *hostConversations) useFirst(ctx context.Context, account string, chats []string) error {
	data := c.settings.Snapshot()
	if !data.Routes.Default.IsZero() || data.Routes.Automatic || data.Routes.Fixed {
		return nil
	}
	if _, err := c.settings.ModelSnapshot().Catalog.Resolve(modelsettings.Selection{}); err == nil {
		return nil
	}
	var first *RouteOption
	for _, option := range c.catalog.View("").Options {
		switch {
		case option.Engine == accountsettings.CLIEngine && option.Route.Account == account:
			first = &option
		case option.Rank > 0:
			return nil // Another one answers already.
		}
	}
	if first == nil || !first.Allowed {
		return nil // It is for channels, or excluded.
	}
	err := c.settings.Update(ctx, func(d *accountsettings.Data) error {
		if !d.Routes.Default.IsZero() {
			return nil
		}
		d.Routes.Default = first.Route
		if d.Routes.Chats == nil {
			d.Routes.Chats = map[string]accountsettings.Route{}
		}
		for _, chat := range chats {
			if _, chosen := d.Routes.Chats[chat]; !chosen {
				d.Routes.Chats[chat] = first.Route
			}
		}
		return nil
	})
	if err == nil && c.publish != nil {
		c.publish("route.default.changed", map[string]any{"account": account})
	}
	return err
}

// ownChats are the chats that every account begins with: the main one, and those of the topics.
func ownChats(main string, places *topics.Service) []string {
	chats := []string{main}
	all, err := places.List(true)
	if err != nil {
		slog.Warn("list the topics", "error", err)
	}
	for _, topic := range all {
		if topic.SessionID != "" {
			chats = append(chats, topic.SessionID)
		}
	}
	return chats
}
