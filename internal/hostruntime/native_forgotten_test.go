package hostruntime

import (
	"context"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"kami/harness/agent"
	"kami/harness/assembly"
	"kami/harness/memory"
	"kami/harness/session"
	"kami/internal/testsupport/session"
)

// forgottenModel keeps every request and answers with the given function.
type forgottenModel struct {
	mu       sync.Mutex
	requests []string
	answer   func(call int) session.AssistantMessage
}

func (m *forgottenModel) Complete(_ context.Context, messages []agent.Message, _ []agent.ToolSpec) (session.AssistantMessage, error) {
	m.mu.Lock()
	m.requests = append(m.requests, fmt.Sprintf("%+v", messages))
	call := len(m.requests)
	m.mu.Unlock()
	return m.answer(call), nil
}

func (m *forgottenModel) seen() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.requests...)
}

// startForgetting gives a running worker and what the owner's approval does to its
// open chats.
func startForgetting(t *testing.T, model agent.Model) (*NativeRuntime, func(ids ...string)) {
	t.Helper()
	store, err := sessionformat.OpenForgotten(filepath.Join(t.TempDir(), "forgotten.json"))
	if err != nil {
		t.Fatal(err)
	}
	phrases, err := memory.NewPhrases([]string{"Calle Luna 3"})
	if err != nil {
		t.Fatal(err)
	}
	factory := nativeRuntimeTestFactory(t, &nativeRuntimeStore{}, model)
	factory.Forgotten = store
	worker := &NativeRuntime{Factory: factory, Identity: assembly.NativeRuntimeIdentity{UserID: "alice", SessionID: "root", Workspace: t.TempDir()}}
	if err := worker.Start(t.Context(), false); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = worker.Close() })
	return worker, func(ids ...string) {
		t.Helper()
		for _, id := range ids {
			if _, err := store.Forget(id, nil, phrases); err != nil {
				t.Error(err)
			}
		}
	}
}
