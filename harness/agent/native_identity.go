package agent

import (
	"context"
	"encoding/json"
	"errors"
)

// restartTokens is the length from which a summary costs less than reading a conversation
// again under another prompt.
const restartTokens = 8_000

// SetPromptIdentity tells whom the system prompt describes. It is asked once for each turn.
// A new answer means a new start of every request, for which the provider would have to read
// the whole conversation again at the full price. A long conversation therefore goes on from
// a summary of it. The summary itself is still made with the prompt before.
func (a *NativeLoop) SetPromptIdentity(identity func() string) { a.identityForTurn = identity }

// restartForIdentity runs before a turn takes its messages, so these stay as they are. It is
// called with mu held, and gives it back while the summary is written.
func (a *NativeLoop) restartForIdentity(ctx context.Context) error {
	if a.identityForTurn == nil || !a.session.Inbox().StartsTurn() {
		return nil
	}
	a.promptIdentity = a.identityForTurn()
	surface, err := a.session.ModelSurface()
	if err != nil || len(surface.Nodes) == 0 || surface.NodeTypes[surface.Nodes[0]] != "system/message" {
		return err
	}
	var head struct{ Source struct{ Identity string } }
	if err := json.Unmarshal(surface.NodeMessages[surface.Nodes[0]], &head); err != nil {
		return err
	}
	if head.Source.Identity == "" || head.Source.Identity == a.promptIdentity {
		return nil // An older prompt does not say whom it describes.
	}
	old, err := selectNativeCompactRange(surface, nil, 0, a.filePath)
	if err != nil || old == nil || old.routeTokens < restartTokens {
		return err
	}
	pinned, err := a.pinTurnModel(ctx)
	if err != nil {
		return err
	}
	a.mu.Unlock()
	_, err = a.compactNative(pinned, 0, 0)
	a.mu.Lock()
	var failed *nativeSummaryFailure
	if errors.As(err, &failed) || ctx.Err() != nil {
		return nil // The turn goes on with the whole conversation, or ends as one that was stopped.
	}
	return err
}
