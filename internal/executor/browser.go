package executor

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"time"
)

const defaultBrowserRoot = "/tmp/agent-browser"

// browserProfiles is what a session's browser folder calls the folder with its profiles.
const browserProfiles = "profiles"

// BrowserWindow opens the browser as wide as a phone, so that its picture can be read in a
// chat. An agent makes it wider with `agent-browser set viewport`.
//
// It is an ordinary window and not a headless one, because websites turn a headless browser
// away without saying so: Booking.com showed it no hotels where a window got 54, and Agoda an
// error. The image draws the window in memory; see build/chromium.
var BrowserWindow = []string{"AGENT_BROWSER_HEADED=1", "AGENT_BROWSER_ARGS=--window-size=500,1000"}

// Keep the socket path short enough for the CLI's named Unix sockets. The
// owner file lets the plugin discover the full Session identity independently.
func browserEnvironment(root, sessionID string) ([]string, error) {
	directory, err := browserDirectory(root, sessionID, sessionID)
	if err != nil {
		return nil, err
	}
	return append([]string{"AGENT_BROWSER_SOCKET_DIR=" + directory, "AGENT_BROWSER_CONTENT_BOUNDARIES=1", "AGENT_BROWSER_MAX_OUTPUT=20000"}, BrowserWindow...), nil
}

// keepBrowserProfiles leads the profiles of a chat to a folder that outlives the container,
// because they hold the owner's sign-ins. The sockets stay where their path is short. An
// existing folder is left alone: a browser may be using it.
func keepBrowserProfiles(root, profiles, sessionID string) error {
	kept := browserPath(profiles, sessionID)
	if err := os.MkdirAll(kept, 0700); err != nil {
		return err
	}
	link := filepath.Join(browserPath(root, sessionID), browserProfiles)
	if err := os.Symlink(kept, link); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	return nil
}

// ReleaseBrowserProfiles removes the locks that Chrome left in the kept profiles. They name
// the container that it ran in, and Chrome refuses a profile that another computer locked.
// It is for the start of the Host, when no browser runs.
func ReleaseBrowserProfiles(profiles string) error {
	locks, err := filepath.Glob(filepath.Join(profiles, "*", "*", "Singleton*"))
	for _, lock := range locks {
		if gone := os.Remove(lock); !errors.Is(gone, os.ErrNotExist) {
			err = errors.Join(err, gone)
		}
	}
	return err
}

// TaskBrowser gives a task that works for a chat a browser of its own, which the chat
// shows. It returns its folder and the variables that lead there. Every task has
// BrowserWindow besides.
func TaskBrowser(chat, task string) (directory string, environment []string, err error) {
	directory, err = browserDirectory(defaultBrowserRoot, taskBrowserKey(task), chat)
	if err != nil {
		return "", nil, err
	}
	// The name tells the browsers of one chat apart.
	digest := sha256.Sum256([]byte(task))
	return directory, []string{"AGENT_BROWSER_SOCKET_DIR=" + directory, "AGENT_BROWSER_SESSION=task-" + hex.EncodeToString(digest[:6])}, nil
}

// RemoveTaskBrowser deletes the folder after the task's processes were stopped.
func RemoveTaskBrowser(task string) error {
	return os.RemoveAll(browserPath(defaultBrowserRoot, taskBrowserKey(task)))
}

// RemoveChatBrowser closes the browsers of a chat, so that Chrome does not write into the
// folder again, and deletes it with the sign-ins that it keeps. It is for a chat that was
// deleted. environment has the PATH with agent-browser, which may be missing.
func RemoveChatBrowser(ctx context.Context, profiles, chat string, environment []string) error {
	return removeChatBrowser(ctx, defaultBrowserRoot, profiles, chat, environment)
}

func removeChatBrowser(ctx context.Context, root, profiles, chat string, environment []string) error {
	directory := browserPath(root, chat)
	if running, _ := filepath.Glob(filepath.Join(directory, "*.pid")); len(running) > 0 {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		// env looks for the program in the PATH that it is given.
		command := exec.CommandContext(ctx, "/usr/bin/env", "agent-browser", "close", "--all")
		command.Env = append(append(shellEnvironment(), environment...), "AGENT_BROWSER_SOCKET_DIR="+directory)
		command.WaitDelay = time.Second
		if out, err := command.CombinedOutput(); err != nil {
			slog.Warn("close the browsers of a deleted chat", "error", err, "output", string(out))
		}
	}
	// The profiles can be there without the folder, which a new container does not have.
	return errors.Join(os.RemoveAll(directory), os.RemoveAll(browserPath(profiles, chat)))
}

// The browser plugin writes such a file while the owner uses a browser, and touches it as
// long as they are there.
const (
	heldFiles = "*.held"
	holdTime  = 10 * time.Minute
)

// TaskBrowserHeld tells whether the owner uses a browser of the task now.
func TaskBrowserHeld(task string) bool {
	return browserHeld(browserPath(defaultBrowserRoot, taskBrowserKey(task)))
}

func browserHeld(directory string) bool {
	files, _ := filepath.Glob(filepath.Join(directory, heldFiles))
	return slices.ContainsFunc(files, func(file string) bool {
		info, err := os.Stat(file)
		return err == nil && time.Since(info.ModTime()) < holdTime
	})
}

func taskBrowserKey(task string) string { return "task/" + task }

func browserPath(root, key string) string {
	digest := sha256.Sum256([]byte(key))
	return filepath.Join(root, hex.EncodeToString(digest[:8]))
}

func browserDirectory(root, key, chat string) (string, error) {
	directory := browserPath(root, key)
	if err := os.MkdirAll(directory, 0700); err != nil {
		return "", err
	}
	owner := filepath.Join(directory, "owner.json")
	data, _ := json.Marshal(struct {
		SessionID string `json:"agentSessionId"`
	}{chat})
	return directory, claim(owner, data)
}

// claim writes a file that nobody ever sees half written: another process may
// be starting the same Session, and this one may be killed at any moment.
func claim(owner string, data []byte) error {
	existing, err := os.ReadFile(owner)
	if errors.Is(err, os.ErrNotExist) {
		file, err := os.CreateTemp(filepath.Dir(owner), ".owner-*")
		if err != nil {
			return err
		}
		defer os.Remove(file.Name())
		_, err = file.Write(data)
		if err = errors.Join(err, file.Close()); err != nil {
			return err
		}
		if err := os.Link(file.Name(), owner); err == nil || !errors.Is(err, os.ErrExist) {
			return err
		}
		existing, err = os.ReadFile(owner) // Someone else was first.
		if err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	if string(existing) != string(data) {
		return fmt.Errorf("browser directory owner mismatch")
	}
	return nil
}
