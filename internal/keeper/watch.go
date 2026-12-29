package keeper

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"time"
)

const (
	endsWithin  = 10 * time.Minute // this many ends in this time are too many
	endsAllowed = 3
	muteTime    = 5 * time.Minute // a program may run without answering
	lookEvery   = 15 * time.Second
)

// health is what is known of one container. It is not saved: after a restart of this
// service, a broken version shows itself again.
type health struct {
	ends  []time.Time
	mute  time.Time // since when it does not answer
	safe  bool      // it was started without the owner's additions already
	given bool      // nothing helped
	// fell is set until a program that ran before this service ended runs again. It ended with
	// Docker or the computer, which looks as if the owner had stopped it.
	fell bool
}

// condition is what a look at a container found.
type condition struct {
	running, asked, answers bool
	code                    any
}

// verdict decides what to do about a container.
func (h *health) verdict(now time.Time, c condition) (again bool, broken string) {
	if c.running && c.answers {
		h.mute, h.given = time.Time{}, false
		return false, ""
	}
	if c.running {
		if h.mute.IsZero() {
			h.mute = now
		}
		if now.Sub(h.mute) >= muteTime {
			h.mute = time.Time{}
			return false, fmt.Sprintf("it did not answer for %.0f minutes", muteTime.Minutes())
		}
		return false, ""
	}
	h.mute = time.Time{}
	if c.asked { // The owner stopped it.
		h.ends = nil
		return false, ""
	}
	recent := h.ends[:0]
	for _, end := range h.ends {
		if now.Sub(end) < endsWithin {
			recent = append(recent, end)
		}
	}
	h.ends = append(recent, now)
	if len(h.ends) >= endsAllowed {
		h.ends = nil
		return false, fmt.Sprintf("it ended %d times within %.0f minutes, the last time with code %v", endsAllowed, endsWithin.Minutes(), c.code)
	}
	return true, ""
}

// watch looks at the Hosts and the Controller. None of them has a restart policy, so a
// program that ends stays down until somebody starts it.
func (s *Service) watch(ctx context.Context) error {
	if s.now().Sub(s.looked) < lookEvery {
		return nil
	}
	s.looked = s.now()
	names, err := s.at.accounts()
	if err != nil {
		return err
	}
	var problems []error
	for _, account := range names {
		hosts, err := s.at.hosts(ctx, account)
		if err != nil || len(hosts) != 1 {
			problems = append(problems, err) // None is there before the account was opened.
			continue
		}
		problems = append(problems, s.look(ctx, account, account, roleHost, hosts[0]), s.joined(ctx, account, hosts[0]))
	}
	controller, err := s.at.service(ctx, roleController)
	if err != nil {
		return errors.Join(append(problems, err)...)
	}
	return errors.Join(append(problems, s.look(ctx, "", s.sharedBy(), roleController, controller))...)
}

// sharedBy is the account whose version brought the Controller, if one did.
func (s *Service) sharedBy() string {
	state := s.store.Read()
	for name, account := range state.Accounts {
		if version, _ := account.version(account.Running); version.Controller != "" && version.ID != Factory {
			return name
		}
	}
	return ""
}

// recall gives what is known of a container, and saves whether it is meant to run. At the first
// look after a restart, one that ran before was not stopped by the owner.
func (s *Service) recall(key string, c *condition) (*health, error) {
	up := s.store.Read().Up[key]
	h := s.health[key]
	if h == nil {
		h = &health{fell: up}
		s.health[key] = h
	}
	h.fell = h.fell && !c.running
	c.asked = c.asked && !h.fell
	if meant := c.running || !c.asked; meant != up {
		return h, s.store.Change(func(state *State) error {
			if state.Up == nil {
				state.Up = map[string]bool{}
			}
			state.Up[key] = meant
			return nil
		})
	}
	return h, nil
}

func (s *Service) look(ctx context.Context, key, account, role, id string) error {
	c, err := s.at.condition(ctx, role, id)
	if err != nil {
		return err
	}
	h, err := s.recall(key, &c)
	if err != nil {
		return err
	}
	again, broken := h.verdict(s.now(), c)
	switch {
	case again:
		slog.Warn("a program of Kami ended and is started again", "role", role, "account", account, "code", c.code)
		return s.at.engine.call(ctx, http.MethodPost, "/containers/"+id+"/start", nil, nil, nil)
	case broken == "" || h.given:
		return nil
	case account == "":
		h.given = true
		return fmt.Errorf("the Controller of the release does not work: %s", broken)
	}
	state := s.store.Read()
	a := state.Accounts[account]
	if a == nil {
		return nil
	}
	slog.Error("a version stopped working", "account", account, "version", a.Running, "reason", broken)
	if a.Waiting != nil {
		return s.Back(ctx, account, broken)
	}
	target, safe := s.fallback(a)
	if a.Running == Factory && h.safe {
		h.given = true
		return s.store.ChangeAccount(account, func(_ *State, a *Account) error { a.tell("failed", Factory, broken, s.now()); return nil })
	}
	h.safe = safe
	return s.Choose(ctx, account, target, broken, safe)
}

// fallback is the version to try when the one that runs does not work any more.
func (s *Service) fallback(a *Account) (id string, safe bool) {
	for _, id := range []string{a.Kept, a.Earlier} {
		if _, known := a.version(id); known && id != a.Running && id != Factory {
			return id, false
		}
	}
	return Factory, true
}

func (i *installation) condition(ctx context.Context, role, id string) (condition, error) {
	container, err := i.engine.container(ctx, id)
	if err != nil {
		return condition{}, err
	}
	state, _ := container["State"].(object)
	out := condition{running: state["Running"] == true, code: state["ExitCode"]}
	if out.running {
		look, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		_, err := i.engine.inside(look, id, questions[role]...)
		out.answers = err == nil
		return out, nil
	}
	finished, _ := state["FinishedAt"].(string)
	at, err := time.Parse(time.RFC3339Nano, finished)
	if err != nil || at.Year() < 2000 {
		out.asked = true // It was created and never started.
		return out, nil
	}
	// Docker tells of a signal that somebody sent, which a crash does not have. It forgets
	// after a restart; then a Host that ended as it should counts as stopped.
	asked, err := i.engine.signalled(ctx, id, at)
	out.asked = asked || out.code == float64(0)
	return out, err
}

// signalled says whether somebody ended a container around the time when it ended.
func (e *Engine) signalled(ctx context.Context, id string, at time.Time) (bool, error) {
	filters, err := json.Marshal(map[string][]string{"type": {"container"}, "event": {"kill"}, "container": {id}})
	if err != nil {
		return false, err
	}
	var out text
	err = e.call(ctx, http.MethodGet, "/events", url.Values{"filters": {string(filters)}, "since": {fmt.Sprint(at.Add(-time.Minute).Unix())}, "until": {fmt.Sprint(at.Add(2 * time.Second).Unix())}}, nil, &out)
	if errors.Is(err, io.EOF) {
		err = nil
	}
	return len(out) > 0, err
}
