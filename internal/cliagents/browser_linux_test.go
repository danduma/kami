package cliagents

import (
	"bytes"
	"crypto/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/internal/executor"
)

// The image's Chromium starts within the limits of an agent, as the ordinary window that
// websites do not turn away.
func TestAnAgentCanStartTheBrowser(t *testing.T) {
	builder, err := executor.NewVerifiedBuilder("container")
	if err != nil {
		t.Skip("needs the Host image: " + err.Error())
	}
	const chromium = "/usr/bin/chromium"
	for _, path := range []string{chromium, "/etc/chromium.d/kami"} {
		if _, err := os.Stat(path); err != nil {
			t.Skip("needs the Host image: " + err.Error())
		}
	}
	e, root := environments(t)
	session := ownerSession(root, NewAccount(Codex, "one", SignedIn))
	session.ID, session.Chat = strings.ToLower(rand.Text()), rand.Text()
	environment := open(t, e, session)
	t.Cleanup(func() { _ = e.Remove(session.ID) })
	profile := filepath.Join(environment.Files, "browser")
	program, err := builder.Program(environment.Access, environment.Variables, chromium,
		"--no-sandbox", "--no-first-run", "--user-data-dir="+profile, "--remote-debugging-port=0", "about:blank")
	if err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	program.Stderr = &output
	if err := program.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan error, 1)
	go func() { ended <- program.Wait() }()
	// It writes its port at once and dies a second later when it lacks something.
	select {
	case err := <-ended:
		t.Fatalf("Chromium ended: %v\n%s", err, output.String())
	case <-time.After(5 * time.Second):
	}
	_, err = os.Stat(filepath.Join(profile, "DevToolsActivePort"))
	_ = program.Process.Kill()
	<-ended
	if err != nil {
		t.Fatalf("Chromium is not ready: %v\n%s", err, output.String())
	}
}
