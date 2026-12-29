package programs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"kami/internal/approvals"
	"kami/internal/keeper/protocol"
)

type held struct {
	ID     string `json:"id"`
	Wish   Wish   `json:"wish"`
	Forget bool   `json:"forget,omitempty"`
}

func size(bytes float64) string {
	if bytes < 1e9 {
		return fmt.Sprintf("%.0f MB", bytes/1e6)
	}
	return fmt.Sprintf("%.1f GB", bytes/1e9)
}

// Ask puts a program before the owner as a card.
func (s *Service) Ask(ctx context.Context, origin approvals.Origin, id, reason string, wish Wish) (approvals.Request, error) {
	entry, known := find(id)
	if !known {
		return approvals.Request{}, ErrUnknown
	}
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return approvals.Request{}, err
	}
	one, running := s.view(entry, now, true), runningOf(now, id)
	installed := running != nil && running.Port != 0
	if installed && running.Version == entry.Version {
		return approvals.Request{}, fmt.Errorf("%s %s runs already", entry.Name, entry.Version)
	}
	if !installed && one.NeedsEmail && wish.Email == "" && s.get(id).Values["email"] == "" {
		return approvals.Request{}, errors.New("it needs the mail address for its first account; ask the owner which one")
	}
	title := "Install " + entry.Name
	lines := []string{entry.About + ".", entry.Licence}
	if installed {
		title = "Update " + entry.Name + " to " + entry.Version
		lines = []string{"Version " + running.Version + " runs now. It stops for some minutes. Its data is copied first, and Kami goes back to " + running.Version + " if the new version does not answer."}
	} else {
		lines = append(lines, fmt.Sprintf("Version %s. It takes up to %s of memory and about %s of disk. Free are %s of memory and %s of disk.", entry.Version, size(float64(entry.Memory)), size(float64(entry.Disk)), size(float64(max(0, now.Memory-now.Used))), size(float64(now.Free))))
		if one.Tight != "" {
			lines = append(lines, "That is tight. It can be slow here or not start, and then nothing of it stays.")
		}
		lines = append(lines, "It runs beside Kami, with a network and data of its own, and sees nothing of Kami's. Its data is in Kami's backup.")
		if one.NeedsEmail {
			lines = append(lines, "First account: "+wish.Email)
		}
		if len(one.Copies) > 0 && s.get(id).Recipe != nil && !wish.Fresh {
			lines = append(lines, "It begins with its data of "+one.Copies[0].At.Format("2 January 2006")+".")
		}
		if entry.Hosted != "" {
			lines = append(lines, "Its maker also runs it for others, for a fee: "+entry.Hosted)
		}
	}
	return s.card(InstallKind, origin, approvals.Card{Title: title, Reason: reason, Detail: strings.Join(lines, "\n\n")}, held{ID: id, Wish: wish})
}

// AskRemove puts the removal before the owner.
func (s *Service) AskRemove(ctx context.Context, origin approvals.Origin, id, reason string, forget bool) (approvals.Request, error) {
	entry, known := find(id)
	if !known {
		return approvals.Request{}, ErrUnknown
	}
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return approvals.Request{}, err
	}
	if runningOf(now, id) == nil && !forget {
		return approvals.Request{}, ErrNotHere
	}
	detail := "A last copy of its data stays with Kami. If you install it again, it goes on from there."
	if forget {
		detail = "Its data and all copies of it are deleted. This cannot be undone."
	}
	return s.card(RemoveKind, origin, approvals.Card{Title: "Remove " + entry.Name, Reason: reason, Detail: detail}, held{ID: id, Forget: forget})
}

func (s *Service) card(kind string, origin approvals.Origin, card approvals.Card, what held) (approvals.Request, error) {
	if origin.Chat == "" {
		return approvals.Request{}, errors.New("nobody can be asked here")
	}
	payload, err := json.Marshal(what)
	if err != nil {
		return approvals.Request{}, err
	}
	card.Payload = payload
	return s.Approvals.Create(approvals.Draft{Kind: kind, Origin: origin, Card: card})
}

func notMade(err error) error { return fmt.Errorf("%w: %w", approvals.ErrNotMade, err) }

func (s *Service) allowed(ctx context.Context, r approvals.Request) (string, error) {
	var what held
	if err := json.Unmarshal(r.Payload, &what); err != nil {
		return "", notMade(err)
	}
	entry, known := find(what.ID)
	if !known {
		return "", notMade(ErrUnknown)
	}
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return "", notMade(err)
	}
	// After a restart of Kami in the middle, the recovery service has gone on.
	if running := runningOf(now, what.ID); running == nil || running.State == protocol.ProgramFailed || running.State == protocol.ProgramRunning && running.Version != entry.Version && !s.settling(what.ID) {
		if err := s.Install(ctx, what.ID, what.Wish); err != nil {
			return "", notMade(err)
		}
	}
	return s.outcome(ctx, entry)
}

// settling says that something is still to be done for a program.
func (s *Service) settling(id string) bool {
	one := s.get(id)
	return one.Next != nil || one.Load != ""
}

// outcome waits for the end and says what came of it.
func (s *Service) outcome(ctx context.Context, entry Entry) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Hour)
	defer cancel()
	for {
		now, err := s.Keeper.Programs(ctx)
		if err == nil {
			v := s.view(entry, now, true)
			switch {
			case v.State == protocol.ProgramFailed || v.State == "" && v.Problem != "":
				return "", notMade(errors.New(v.Problem))
			case v.State == protocol.ProgramRunning && !s.settling(entry.ID) && (v.Linked || v.Problem != "" || len(entry.Plugin.Values) == 0 || s.get(entry.ID).Unplugged):
				if v.Runs != entry.Version {
					return "", notMade(errors.New(v.Problem))
				}
				return s.said(entry, v), nil
			}
		}
		select {
		case <-ctx.Done():
			return "", fmt.Errorf("it is not ready yet; look on the page Connectors: %w", ctx.Err())
		case <-time.After(waiting):
		}
	}
}

var waiting = 2 * time.Second

func (s *Service) said(entry Entry, v View) string {
	text := entry.Name + " " + v.Runs + " runs at " + v.Address + "."
	if v.Local {
		text += " Only the computer that Kami runs on reaches this address."
	}
	if v.Account != "" {
		text += " The first account is " + v.Account + "; its password is on the page Connectors, beside " + entry.Name + "."
	}
	text += " " + entry.First
	switch {
	case v.Linked:
		text += " Kami is connected to it."
	case v.Problem != "":
		text += " " + v.Problem
	}
	return text
}

func (s *Service) removed(ctx context.Context, r approvals.Request) (string, error) {
	var what held
	if err := json.Unmarshal(r.Payload, &what); err != nil {
		return "", notMade(err)
	}
	if err := s.Remove(ctx, what.ID, what.Forget); err != nil {
		return "", err
	}
	if what.Forget {
		return "It is removed with all its data.", nil
	}
	return "It is removed. A copy of its data stays with Kami.", nil
}
