package cliagent

import (
	"strings"
	"testing"

	"kami/enginebridge"
)

// The owner reads why an agent did not start. Other people in a channel read only that it did not.
func TestAFailedStartSaysWhyToTheOwnerOnly(t *testing.T) {
	e, _ := testEngine(t, t.TempDir()) // Without a recording, the backend cannot open a CLI.
	for _, channel := range []string{"", "one"} {
		s, err := e.Create(t.Context(), enginebridge.SessionOptions{Scope: "chat:one", Workspace: t.TempDir(), Channel: channel})
		if err != nil {
			t.Fatal(err)
		}
		r, err := s.Submit(t.Context(), input("hello"))
		if err != nil {
			t.Fatal(err)
		}
		state := await(t, s, r)
		if state.Execution != "failed" || state.Failure == nil {
			t.Fatalf("%+v", state)
		}
		if told := strings.Contains(state.Failure.Message, "unexpected open"); told != (channel == "") {
			t.Errorf("channel %q: %s", channel, state.Failure.Message)
		}
	}
}
