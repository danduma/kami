package cliagents

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"kami/internal/cliagents/driver"
)

func TestShellRunsOnTheChosenAccount(t *testing.T) {
	p := newPeople(t, slowly)
	p.codex("1.0.0", `case "$*" in *by-hand*) echo "$*"; cat "$CODEX_HOME/auth.json"; cat; exit 3;; *wait*) echo ready; read -r never;; esac
`+accountCodex)
	first, second := p.signedIn("", "anna"), p.signedIn("", "ben")
	account := func(id string) Account { return p.status(id).Account }
	folder := filepath.Join(p.root, "workspaces", "shell")
	must(t, os.MkdirAll(folder, 0o700))
	for id, who := range map[string]string{first: "anna", second: "ben"} {
		var out, errOut bytes.Buffer
		code, err := p.accounts.Shell(t.Context(), Session{Account: account(id), Workspace: folder}, folder, driver.Streams{In: strings.NewReader(" typed"), Out: &out, Err: &errOut}, "by-hand", "two words")
		if err != nil || code != 3 || !strings.Contains(out.String(), "by-hand two words\n"+who+" typed") {
			t.Fatal(code, err, out.String(), errOut.String())
		}
	}
	left, err := os.ReadDir(filepath.Dir(p.folders.Session("any")))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	for _, entry := range left {
		if strings.HasPrefix(entry.Name(), "shell-") {
			t.Errorf("%s was left behind", entry.Name())
		}
	}

	off := account(first)
	off.Enabled = false
	if _, err := p.accounts.Shell(t.Context(), Session{Account: off, Workspace: folder}, folder, driver.Streams{}, "by-hand"); err == nil {
		t.Fatal("ran on an account that is turned off")
	}
}

type toldOnce struct{ once chan struct{} }

func (w toldOnce) Write(data []byte) (int, error) {
	select {
	case w.once <- struct{}{}:
	default:
	}
	return len(data), nil
}

func TestShellEndsWithTheHost(t *testing.T) {
	p := newPeople(t, slowly)
	p.codex("1.0.0", `case "$*" in *wait*) echo ready; while :; do sleep 0.1; done;; esac
`+accountCodex)
	account := p.status(p.signedIn("", "anna")).Account
	folder := filepath.Join(p.root, "workspaces", "shell")
	must(t, os.MkdirAll(folder, 0o700))
	ready, ended := toldOnce{make(chan struct{}, 1)}, make(chan error, 1)
	go func() {
		_, err := p.accounts.Shell(context.Background(), Session{Account: account, Workspace: folder}, folder, driver.Streams{Out: ready, Err: ready}, "wait")
		ended <- err
	}()
	<-ready.once
	p.accounts.Close()
	if err := <-ended; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestWrappersRunTheDefaultAccount(t *testing.T) {
	folders := Folders{t.TempDir()}
	for range 2 {
		must(t, folders.WriteWrappers())
	}
	tools := t.TempDir()
	must(t, os.WriteFile(filepath.Join(tools, "kami"), []byte("#!/bin/sh\nprintf '%s|' \"$@\"\n"), 0o700))
	entries, err := os.ReadDir(folders.Wrappers())
	if err != nil || len(entries) != len(specs) {
		t.Fatal(entries, err)
	}
	for _, spec := range specs {
		command := exec.Command(filepath.Join(folders.Wrappers(), string(spec.ID)), "exec", "two words")
		command.Env = []string{"PATH=" + tools + ":/usr/bin:/bin"}
		if out, err := command.CombinedOutput(); err != nil || string(out) != "agents|shell|--default|"+string(spec.ID)+"|--|exec|two words|" {
			t.Errorf("%s: %q %v", spec.ID, out, err)
		}
	}
}

func TestOverviewNamesTheVersionToGoBackTo(t *testing.T) {
	c := newComputer(t)
	installs := c.open()
	codex := func() Program {
		t.Helper()
		all, err := installs.Overview()
		if err != nil || len(all) != len(specs) || all[0].ID != Codex {
			t.Fatal(all, err)
		}
		return all[0]
	}
	if got := codex(); got.Version != "" || got.Previous != "" || got.Installing || !got.Channels {
		t.Fatalf("%+v", got)
	}
	c.codex("1.0.0", goodCodex)
	c.install(installs, Codex, "1.0.0")
	c.codex("1.1.0", goodCodex)
	c.update(installs, Codex, "1.1.0")
	if got := codex(); got.Version != "1.1.0" || got.Previous != "1.0.0" {
		t.Fatalf("%+v", got)
	}
	if version, err := installs.Hold(Codex, "1.1.0"); err != nil || version != "1.0.0" {
		t.Fatal(version, err)
	}
	if got := codex(); got.Version != "1.0.0" || got.Previous != "" {
		t.Fatalf("%+v", got)
	}
}

// inFront runs the program in front of agent-browser with a stand-in that prints its
// variables, as in a shell of Kami.
func inFront(t *testing.T, directory string, environment []string, arguments ...string) (string, error) {
	t.Helper()
	folders, tools := Folders{t.TempDir()}, t.TempDir()
	must(t, folders.WriteWrappers())
	must(t, os.WriteFile(filepath.Join(tools, "agent-browser"), []byte("#!/bin/sh\necho \"profile=${AGENT_BROWSER_PROFILE#$AGENT_BROWSER_SOCKET_DIR/} args=$AGENT_BROWSER_ARGS $*\"\n"), 0o700))
	command := exec.Command(filepath.Join(folders.Front(), "agent-browser"), arguments...)
	command.Env = append([]string{"PATH=" + folders.Front() + ":" + tools + ":/usr/bin:/bin", "AGENT_BROWSER_SOCKET_DIR=" + directory}, environment...)
	out, err := command.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func TestBrowserWrapperKeepsSignIns(t *testing.T) {
	directory, shell := t.TempDir(), []string{"AGENT_BROWSER_ARGS=--window-size=500,1000"}
	const lasting = " args=--window-size=500,1000,--restore-last-session "
	expect := func(want string, environment []string, arguments ...string) {
		t.Helper()
		if got, err := inFront(t, directory, environment, arguments...); err != nil || got != want+strings.Join(arguments, " ") {
			t.Fatalf("%q %v, want %q", got, err, want)
		}
	}
	expect("profile=profiles/default"+lasting, shell, "open", "a.example")
	expect("profile=profiles/shop"+lasting, shell, "--session", "shop", "open", "a.example")
	expect("profile=profiles/shop"+lasting, shell, "--session=shop", "open", "a.example")
	expect("profile=profiles/task-1"+lasting, append(shell, "AGENT_BROWSER_SESSION=task-1"), "open", "a.example")
	expect("profile= args= ", nil, "--session", "shop", "tab", "t1") // the plugin's own call

	// A browser that was started with its own settings keeps them as long as it runs.
	own := "profile= args=--window-size=500,1000 "
	expect(own, shell, "--session", "walled", "--allowed-domains", "a.example", "open", "a.example")
	must(t, os.WriteFile(filepath.Join(directory, "walled.pid"), []byte(strconv.Itoa(os.Getpid())), 0o600))
	expect(own, shell, "--session", "walled", "snapshot")
	must(t, os.WriteFile(filepath.Join(directory, "walled.pid"), []byte("99999999"), 0o600))
	expect("profile=profiles/walled"+lasting, shell, "--session", "walled", "open", "a.example")
}

func TestBrowserWrapperWaitsForTheOwner(t *testing.T) {
	directory, shell := t.TempDir(), []string{"AGENT_BROWSER_ARGS=--window-size=500,1000"}
	held := filepath.Join(directory, "shop.held")
	must(t, os.WriteFile(held, []byte("one"), 0o600))
	if out, err := inFront(t, directory, shell, "--session", "shop", "click", "@e1"); err == nil || !strings.HasPrefix(out, "The owner is using this browser now.") {
		t.Fatalf("%q %v", out, err)
	}
	for _, free := range []struct {
		environment []string
		arguments   []string
	}{{shell, []string{"open", "a.example"}}, {nil, []string{"--session", "shop", "stream", "status"}}} {
		if out, err := inFront(t, directory, free.environment, free.arguments...); err != nil || !strings.HasPrefix(out, "profile=") {
			t.Fatalf("%v: %q %v", free, out, err)
		}
	}
	old := time.Now().Add(-11 * time.Minute)
	must(t, os.Chtimes(held, old, old))
	if out, err := inFront(t, directory, shell, "--session", "shop", "click", "@e1"); err != nil {
		t.Fatalf("an old file still holds it: %q %v", out, err)
	}
}
