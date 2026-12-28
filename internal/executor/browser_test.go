package executor

import (
	"encoding/json"
	"github.com/google/uuid"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Two processes can start the same Session, and a Host can be killed while it
// writes. Whoever comes second must find a whole owner file or none.
func TestBrowserDirectoryIsMadeOnlyOnce(t *testing.T) {
	root := t.TempDir()
	for range 200 {
		id, start := uuid.NewString(), make(chan struct{})
		failed := make(chan error, 8)
		for range cap(failed) {
			go func() {
				<-start
				_, err := browserEnvironment(root, id)
				failed <- err
			}()
		}
		close(start)
		for range cap(failed) {
			if err := <-failed; err != nil {
				t.Fatal(err)
			}
		}
	}
	id := uuid.NewString()
	environment, err := browserEnvironment(root, id)
	if err != nil {
		t.Fatal(err)
	}
	directory := strings.TrimPrefix(environment[0], "AGENT_BROWSER_SOCKET_DIR=")
	if left, err := os.ReadDir(directory); err != nil || len(left) != 1 {
		t.Fatalf("left in the directory: %v, %v", left, err)
	}
	if err := os.WriteFile(filepath.Join(directory, "owner.json"), []byte(`{"agentSessionId":"another"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := browserEnvironment(root, id); err == nil {
		t.Fatal("took over the directory of another Session")
	}
}

func TestBrowserDirectoriesAreStableAndIsolatedByAgent(t *testing.T) {
	a, b := uuid.NewString(), uuid.NewString()
	first, err := browserEnvironment(defaultBrowserRoot, a)
	if err != nil {
		t.Fatal(err)
	}
	second, err := browserEnvironment(defaultBrowserRoot, b)
	if err != nil {
		t.Fatal(err)
	}
	root := func(env []string) string { return strings.TrimPrefix(env[0], "AGENT_BROWSER_SOCKET_DIR=") }
	t.Cleanup(func() { _ = os.RemoveAll(root(first)); _ = os.RemoveAll(root(second)) })
	again, err := browserEnvironment(defaultBrowserRoot, a)
	if err != nil || root(first) != root(again) || root(first) == root(second) {
		t.Fatal(first, second, again, err)
	}
	// Upstream allows 64-character names; Linux sockaddr_un must fit the result.
	if len(filepath.Join(root(first), strings.Repeat("a", 64)+".sock")) >= 108 {
		t.Fatal("socket directory is too long")
	}
	raw, err := os.ReadFile(filepath.Join(root(first), "owner.json"))
	if err != nil {
		t.Fatal(err)
	}
	var owner struct {
		ID string `json:"agentSessionId"`
	}
	if json.Unmarshal(raw, &owner) != nil || owner.ID != a {
		t.Fatal(string(raw))
	}
}

func TestTheBrowserOfATaskBelongsToItsChat(t *testing.T) {
	chat, one, two := uuid.NewString(), uuid.NewString(), uuid.NewString()
	t.Cleanup(func() { _ = RemoveTaskBrowser(one); _ = RemoveTaskBrowser(two) })
	first, environment, err := TaskBrowser(chat, one)
	if err != nil {
		t.Fatal(err)
	}
	second, other, err := TaskBrowser(chat, two)
	if err != nil || first == second || environment[1] == other[1] {
		t.Fatalf("two tasks share a browser: %v %v %v", environment, other, err)
	}
	if again, _, err := TaskBrowser(chat, one); err != nil || again != first {
		t.Fatal(again, err)
	}
	for _, directory := range []string{first, second} {
		if raw, err := os.ReadFile(filepath.Join(directory, "owner.json")); err != nil || string(raw) != `{"agentSessionId":"`+chat+`"}` {
			t.Fatalf("%s %v", raw, err)
		}
	}
	if err := RemoveTaskBrowser(one); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(first); !os.IsNotExist(err) {
		t.Fatal("the folder is still there")
	}
}

func TestADeletedChatTakesItsBrowserWithIt(t *testing.T) {
	root, profiles, tools, chat, other := t.TempDir(), t.TempDir(), t.TempDir(), uuid.NewString(), uuid.NewString()
	told := filepath.Join(tools, "told")
	if err := os.WriteFile(filepath.Join(tools, "agent-browser"), []byte("#!/bin/sh\necho \"$AGENT_BROWSER_SOCKET_DIR $*\" >> "+told+"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	path := []string{"PATH=" + tools + ":/usr/bin:/bin"}
	for _, id := range []string{chat, other} {
		if _, err := browserEnvironment(root, id); err != nil {
			t.Fatal(err)
		}
	}
	directory := browserPath(root, chat)
	if err := os.WriteFile(filepath.Join(directory, "default.pid"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 { // A deletion can be repeated.
		if err := removeChatBrowser(t.Context(), root, profiles, chat, path); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(directory); !os.IsNotExist(err) {
		t.Fatal("the folder is still there")
	}
	if err := removeChatBrowser(t.Context(), root, profiles, other, path); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(told); err != nil || string(raw) != directory+" close --all\n" {
		t.Fatalf("closed %q, %v", raw, err)
	}
}

func TestABrowserIsHeldForTenMinutes(t *testing.T) {
	directory := t.TempDir()
	if browserHeld(directory) {
		t.Fatal("held without a file")
	}
	file := filepath.Join(directory, "task-1.held")
	if err := os.WriteFile(file, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if !browserHeld(directory) {
		t.Fatal("not held")
	}
	old := time.Now().Add(-holdTime)
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	if browserHeld(directory) {
		t.Fatal("held for ever")
	}
}

// A new container has an empty /tmp. The owner must still be signed in.
func TestTheSignInsOfAChatOutliveTheContainer(t *testing.T) {
	profiles, chat, other := t.TempDir(), uuid.NewString(), uuid.NewString()
	start := func(root, id string) string {
		t.Helper()
		if _, err := browserEnvironment(root, id); err != nil {
			t.Fatal(err)
		}
		for range 2 { // Every start of the session does this.
			if err := keepBrowserProfiles(root, profiles, id); err != nil {
				t.Fatal(err)
			}
		}
		return filepath.Join(browserPath(root, id), browserProfiles, "default")
	}
	before := start(t.TempDir(), chat)
	if err := os.MkdirAll(before, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(before, "Cookies"), []byte("signed in"), 0600); err != nil {
		t.Fatal(err)
	}
	// Chrome's lock is a link to a name that does not exist as a file.
	if err := os.Symlink("old-container-42", filepath.Join(before, "SingletonLock")); err != nil {
		t.Fatal(err)
	}
	if err := ReleaseBrowserProfiles(profiles); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	after := start(root, chat)
	if raw, err := os.ReadFile(filepath.Join(after, "Cookies")); err != nil || string(raw) != "signed in" {
		t.Fatalf("%q, %v", raw, err)
	}
	if _, err := os.Lstat(filepath.Join(after, "SingletonLock")); !os.IsNotExist(err) {
		t.Fatal("the lock of the old container is still there")
	}
	if _, err := os.Stat(filepath.Join(start(root, other), "Cookies")); !os.IsNotExist(err) {
		t.Fatal("another chat has the sign-in")
	}
	// The chat can be deleted before its browser was used in the new container.
	if err := removeChatBrowser(t.Context(), t.TempDir(), profiles, chat, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(browserPath(profiles, chat)); !os.IsNotExist(err) {
		t.Fatal("the sign-ins of a deleted chat are still there")
	}
}
