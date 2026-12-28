package host

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"kami/internal/activity"
	"kami/internal/keeper/protocol"
	"kami/internal/selfchange"
)

// selfNews tells the owner what the recovery service did with the versions of Kami. Most of
// it happens while no Host runs.
type selfNews struct {
	status  func(context.Context) (protocol.Status, error)
	log     *activity.Log
	note    func(activity.Entry)
	deliver func(ctx context.Context, chat, id, text string, quiet bool) error
	chat    func() string
	resting func() bool
	// changed tells the clients to look again. May be nil.
	changed func(kind string, data any)
	last    *string
}

func (n selfNews) run(ctx context.Context) {
	last := ""
	n.last = new(string)
	for {
		if err := n.look(ctx); err != nil && !errors.Is(err, selfchange.ErrNoKeeper) && ctx.Err() == nil && err.Error() != last {
			last = err.Error()
			slog.Warn("ask what became of the versions of Kami", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}

// look tells what is new. The entry in the list comes last: it is what says that the chat
// knows, and the chat takes the same message only once.
func (n selfNews) look(ctx context.Context) error {
	status, err := n.status(ctx)
	if err != nil {
		return err
	}
	if n.changed != nil && n.last != nil {
		now := fmt.Sprint(status.Running, status.Phase, status.Waiting != nil, len(status.Versions), status.Release)
		if status.Build != nil {
			now += status.Build.Version + status.Build.State
		}
		if *n.last != "" && *n.last != now {
			n.changed("self.changed", struct{}{})
		}
		*n.last = now
	}
	titles := map[string]string{}
	for _, version := range status.Versions {
		titles[version.ID] = version.Title
	}
	for _, event := range status.Events {
		entry := activity.Entry{ID: activity.ID(activity.Change, "kami-version", event.ID), Kind: activity.Change, At: event.At.UnixMilli(), Text: titles[event.Version], Detail: event.Reason}
		if _, err := n.log.Get(entry.ID); err == nil {
			continue
		} else if !errors.Is(err, activity.ErrNotFound) {
			return err
		}
		name := "the changed version of Kami"
		if title := titles[event.Version]; title != "" {
			name = fmt.Sprintf("the version of Kami with the change %q", title)
		}
		tell := ""
		switch event.Kind {
		case "installed":
			entry.Title = "Installed a change to Kami"
		case "kept":
			entry.Title = "Kept a change to Kami"
		case "returned", "restored":
			entry.Title, entry.State = "Went back to the Kami before", activity.Stopped
			tell = fmt.Sprintf("[KAMI RECOVERY] Kami went back from %s to the one before. The reason: %s.", name, event.Reason)
			if event.Kind == "restored" {
				entry.Title = "Went back to the Kami before, and to its data"
				tell += " The version before could not read the newer data, so the data from before the change is back. What came after is not lost: it is in a copy, and the owner can restore it."
			}
		case "replaced":
			entry.Title, entry.Text = "Restored older data", ""
			tell = "[KAMI RECOVERY] The older data that the owner chose is in place. What was there until now is kept in a copy of its own."
		case "not-replaced":
			entry.Title, entry.Text, entry.State = "Could not restore older data", "", activity.Failed
			tell = fmt.Sprintf("[KAMI RECOVERY] The owner's older data could not be restored: %s. Everything is as it was.", event.Reason)
		case "failed":
			entry.Title, entry.State = "Kami does not work as it should", activity.Failed
			tell = fmt.Sprintf("[KAMI RECOVERY] The factory version of Kami does not work as it should: %s.", event.Reason)
		default:
			continue // Of a newer service.
		}
		if tell != "" && n.chat() != "" {
			if n.resting() {
				tell += " Plugins that the owner added and scheduled tasks are paused until the owner turns them on again."
			}
			tell += "\nTell the owner this in one or two plain sentences, without technical words. Do not start any work because of it."
			if err := n.deliver(ctx, n.chat(), uuid.NewSHA1(uuid.NameSpaceOID, []byte("kami-version/"+event.ID)).String(), tell, false); err != nil {
				return err
			}
		}
		n.note(entry)
	}
	return nil
}
