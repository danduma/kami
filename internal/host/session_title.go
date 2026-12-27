package host

import (
	"context"
	"errors"
	"strings"
	"unicode"

	"kami/harness/agent"
	"kami/harness/sessiontitle"
	"kami/internal/modelsettings"
)

func (m *hostModels) generateTitle(ctx context.Context, route agent.ModelRoute, text string) (string, error) {
	m.mu.RLock()
	model, err := m.selectedLocked(route)
	m.mu.RUnlock()
	if err != nil {
		return "", err
	}
	// Reuse the chosen endpoint's actual adapter, protocol and authentication.
	// This request has no conversation surface or executable tools.
	ctx = agent.WithModelRoute(ctx, route)
	ctx = agent.WithModelCallOptions(ctx, agent.ModelCallOptions{Purpose: "session-title", MaxOutputTokens: sessiontitle.MaxOutputTokens})
	result, err := model.Complete(ctx, []agent.Message{
		{Role: "system", Content: sessiontitle.System},
		{Role: "user", Content: text},
	}, nil)
	if err != nil {
		return "", err
	}
	if result.MaxTokens || len(result.ToolCalls) > 0 {
		return "", errors.New("invalid title response")
	}
	return result.Content, nil
}

// routedTitle names a chat that a route of the owner runs. A native model names it if one
// is set up; otherwise the first message does, so that no CLI turn is spent on it.
func (m *hostModels) routedTitle(ctx context.Context, text string) (string, error) {
	m.mu.RLock()
	choice := m.snapshot.Catalog.Default()
	effort := m.snapshot.Catalog.Effort(choice)
	m.mu.RUnlock()
	if choice != (modelsettings.Selection{}) {
		if title, err := m.generateTitle(ctx, agent.ModelRoute{Provider: choice.EndpointID, Model: choice.ModelID, ReasoningEffort: effort}, text); err == nil && strings.TrimSpace(title) != "" {
			return title, nil
		}
	}
	return titleFromMessage(text), nil
}

// titleFromMessage takes the first words of the first line.
func titleFromMessage(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	words := strings.Fields(line)
	if len(words) > 7 {
		words = words[:7]
	}
	title := strings.TrimRight(strings.Join(words, " "), ".,;:!?-–— ")
	if len(title) > 60 {
		title = strings.ToValidUTF8(title[:60], "")
	}
	if title == "" {
		return "New chat"
	}
	r := []rune(title)
	r[0] = unicode.ToUpper(r[0])
	return string(r)
}
