package host

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/internal/activity"
	"kami/internal/keeper/protocol"
)

func TestTheOwnerHearsOnceWhatBecameOfAVersion(t *testing.T) {
	log, err := activity.Open(filepath.Join(t.TempDir(), "activity.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer log.Close()
	at := time.Date(2030, 5, 1, 9, 0, 0, 0, time.UTC)
	status := protocol.Status{Versions: []protocol.Release{{ID: "clock", Title: "Show the time"}}, Events: []protocol.Event{
		{ID: "1", Kind: "installed", Version: "clock", At: at},
		{ID: "2", Kind: "restored", Version: "clock", Reason: "it did not start", At: at.Add(time.Minute)},
		{ID: "3", Kind: "something-newer", Version: "clock", At: at.Add(time.Minute)},
	}}
	var told []string
	broken := true
	n := selfNews{status: func(context.Context) (protocol.Status, error) { return status, nil }, log: log,
		note: func(e activity.Entry) { _, _ = log.Add(e) }, chat: func() string { return "main" }, resting: func() bool { return true },
		deliver: func(_ context.Context, _, _, text string, quiet bool) error {
			if broken {
				return errors.New("the chat is not ready")
			}
			told = append(told, text)
			return nil
		}}
	if err := n.look(t.Context()); err == nil {
		t.Fatal("a message that was not delivered counts as told")
	}
	broken = false
	for range 2 {
		if err := n.look(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if len(told) != 1 || !strings.Contains(told[0], `"Show the time"`) || !strings.Contains(told[0], "it did not start") || !strings.Contains(told[0], "are paused") {
		t.Fatalf("told %q", told)
	}
	listed, err := log.Read(activity.Cursor{At: at.Add(time.Hour).UnixMilli()}, 10)
	if err != nil || len(listed) != 2 || listed[0].State != activity.Stopped || listed[1].Text != "Show the time" {
		t.Fatalf("%+v %v", listed, err)
	}
}
