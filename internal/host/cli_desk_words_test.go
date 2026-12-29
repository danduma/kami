package host

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	sessionformat "kami/harness/session"
	"kami/harness/tools"
)

// What the owner wrote reaches the agent also when Kami's task says something else.
func TestAnAgentGetsTheOwnersOwnWords(t *testing.T) {
	type said struct{ role, kind, text string }
	prompt := func(chat ...said) string {
		t.Helper()
		var events []sessionformat.Event
		for i, m := range chat {
			message := map[string]any{"id": string(rune('a' + i)), "role": m.role, "content": []any{map[string]string{"type": "text", "text": m.text}}, "source": map[string]string{"kind": m.kind}}
			kind, data := "user/message", any(message)
			if m.role == "assistant" {
				kind, data = "assistant/message", map[string]any{"message": message, "step": 1, "turn": 1, "stream": []any{}}
			}
			raw, err := json.Marshal(data)
			if err != nil {
				t.Fatal(err)
			}
			events = append(events, sessionformat.Event{Seq: uint64(i), Type: kind, Data: raw, SurfaceOp: json.RawMessage(`"append"`)})
		}
		desk := taskDesk{chat: "chat", conversation: func() ([]sessionformat.Event, error) { return events, nil }}
		start, err := desk.start(t.Context(), tools.AgentTask{Prompt: "List songs. Change no account."})
		if err != nil {
			t.Fatal(err)
		}
		return start.Prompt
	}
	got := prompt(said{"user", "user", "Too old"}, said{"user", "user", "Make a playlist for the jungle."}, said{"assistant", "model", "Which mood?"},
		said{"user", "user", "All three\nmoods"}, said{"user", "agent-message", "An agent reports."}, said{"user", "user", strings.Repeat("x", ownLength+9)})
	for _, want := range []string{"List songs. Change no account.\n\n", "> Make a playlist for the jungle.\n\n> All three\n> moods\n\n> xxx", "x […]"} {
		if !strings.Contains(got, want) {
			t.Errorf("no %q in\n%s", want, got)
		}
	}
	for _, other := range []string{"Too old", "Which mood?", "An agent reports."} {
		if strings.Contains(got, other) {
			t.Errorf("%q does not belong in\n%s", other, got)
		}
	}
	// A scheduled task has instructions of its own.
	if got := prompt(said{"user", "user", "Good night"}, said{"user", "schedule", "Look for news."}); got != "List songs. Change no account." {
		t.Error(got)
	}
	// Words that cannot be read do not stop the work.
	desk := taskDesk{chat: "chat", conversation: func() ([]sessionformat.Event, error) { return nil, errors.New("damaged") }}
	if start, err := desk.start(t.Context(), tools.AgentTask{Prompt: "Go"}); err != nil || start.Prompt != "Go" {
		t.Error(start.Prompt, err)
	}
}
