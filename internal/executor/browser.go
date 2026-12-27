package executor

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const defaultBrowserRoot = "/tmp/agent-browser"

// The browser opens as wide as a phone, so that its picture can be read in a chat.
// An agent makes it wider with `agent-browser set viewport`.
const browserWindow = "AGENT_BROWSER_ARGS=--window-size=500,1000"

// Keep the socket path short enough for the CLI's named Unix sockets. The
// owner file lets the plugin discover the full Session identity independently.
func browserEnvironment(root, sessionID string) ([]string, error) {
	directory, err := browserDirectory(root, sessionID, sessionID)
	if err != nil {
		return nil, err
	}
	return []string{"AGENT_BROWSER_SOCKET_DIR=" + directory, "AGENT_BROWSER_CONTENT_BOUNDARIES=1", "AGENT_BROWSER_MAX_OUTPUT=20000", browserWindow}, nil
}

// TaskBrowser gives a task that works for a chat a browser of its own, which the chat
// shows. It returns its folder and the variables that lead there.
func TaskBrowser(chat, task string) (directory string, environment []string, err error) {
	directory, err = browserDirectory(defaultBrowserRoot, taskBrowserKey(task), chat)
	if err != nil {
		return "", nil, err
	}
	// The name tells the browsers of one chat apart.
	digest := sha256.Sum256([]byte(task))
	return directory, []string{"AGENT_BROWSER_SOCKET_DIR=" + directory, "AGENT_BROWSER_SESSION=task-" + hex.EncodeToString(digest[:6]), browserWindow}, nil
}

// RemoveTaskBrowser deletes the folder after the task's processes were stopped.
func RemoveTaskBrowser(task string) error {
	return os.RemoveAll(browserPath(defaultBrowserRoot, taskBrowserKey(task)))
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
