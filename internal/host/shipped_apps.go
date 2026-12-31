package host

import (
	"context"
	"io/fs"
	"log/slog"

	shippedapps "kami/extensions/apps"
	"kami/internal/apps"
	"kami/internal/connectors"
)

// shipApps installs the Apps that come with Kami when they are first of use, and keeps them
// up to date. It looks again whenever something comes on wake.
func shipApps(ctx context.Context, store *apps.Store, accounts *connectors.Service, maps *mapDesk, wake <-chan struct{}) {
	if err := maps.update(ctx); err != nil && ctx.Err() == nil {
		slog.Error("update the Map App", "error", err)
	}
	for {
		if can, err := accounts.CanPost(); err != nil {
			slog.Error("read the accounts that can post", "error", err)
		} else if can {
			if err := shipPosts(ctx, store); err != nil && ctx.Err() == nil {
				slog.Error("install the Posts App", "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-wake:
		}
	}
}

func shipPosts(ctx context.Context, store *apps.Store) error {
	files, err := fs.Sub(shippedapps.Files, "posts")
	if err != nil {
		return err
	}
	return store.Ship(ctx, apps.Shipped{Name: "posts", Title: "Posts", Files: files, Page: "page"})
}
