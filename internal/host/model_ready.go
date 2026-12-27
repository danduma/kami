package host

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"kami/internal/modelsettings"
	"kami/internal/responsesocket"
	"kami/providers/model/mainmodel"
)

// keepReady has the connection to the model provider open, and its sign-in renewed, before
// a message needs them: at the start, when the owner opens an app, and as long as one is open.
func (m *hostModels) keepReady(ctx context.Context, opened <-chan struct{}, watched func() bool) {
	again := time.NewTicker(5 * time.Minute)
	defer again.Stop()
	wait := func() bool {
		for {
			select {
			case <-ctx.Done():
				return false
			case <-opened:
				return true
			case <-again.C:
				if watched() {
					return true
				}
			}
		}
	}
	for {
		if err := m.getReady(ctx); err != nil && ctx.Err() == nil {
			slog.Debug("get the model provider ready", "error", err)
		}
		if !wait() {
			return
		}
	}
}

func (m *hostModels) getReady(ctx context.Context) error {
	m.mu.RLock()
	choice := m.frontChoice(m.snapshot.Catalog)
	endpoint, err := m.snapshot.Catalog.Resolve(choice)
	if err != nil {
		m.mu.RUnlock()
		return err
	}
	if strings.TrimRight(endpoint.BaseURL, "/")+"/responses" != responsesocket.Endpoint || modelsettings.NormalizeProtocol(endpoint.Protocol) != modelsettings.Responses {
		m.mu.RUnlock()
		return nil
	}
	turn, err := m.turnModelLocked(choice)
	m.mu.RUnlock()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	return responsesocket.Warm(ctx, turn.Model.(mainmodel.Model).Transport, endpoint.APIKey)
}
