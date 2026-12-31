package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/localstate"
)

// routeRecovery warns the owner before an account stops working, and goes on with chats
// whose turn found no route as soon as one can work again.
type routeRecovery struct {
	// status lists the CLI accounts. May be nil.
	status func() ([]cliagents.AccountStatus, error)
	// notice puts a warning on the owner's devices, only when no other account can take
	// over. May be nil.
	notice func(text string) error
	// fixed says that the owner chose this account and that no other may take over. May be
	// nil.
	fixed func(cliagents.Account) bool
	// publish tells clients. May be nil.
	publish func(string, any)
	// eligible tells whether a chat has a route that can work now.
	eligible func(chat string) bool
	// wake goes on with a chat whose turn found no route.
	wake func(ctx context.Context, chat string) error
	// path keeps what was warned about, so that a restart does not repeat it. Empty keeps
	// it in memory.
	path string
	now  func() time.Time

	mu      sync.Mutex
	stalled map[string]*NoRoute
	woke    map[string]time.Time // when a stalled chat was last woken
	warned  map[string]string    // account|window -> "low" or "out"
	loaded  bool
	look    chan struct{}
}

func (r *routeRecovery) clock() time.Time {
	if r.now != nil {
		return r.now()
	}
	return clock.Now()
}

func (r *routeRecovery) waiting(chat string, why *NoRoute) {
	r.mu.Lock()
	if r.stalled == nil {
		r.stalled = map[string]*NoRoute{}
	}
	r.stalled[chat] = why
	r.mu.Unlock()
	if r.publish != nil {
		r.publish("chat.route.waiting", map[string]any{"chat": chat, "reasons": why.Reasons, "resetsAt": why.ResetsAt})
	}
	r.poke()
}

// wakeAgain is how long a woken chat that failed again waits before the next attempt.
const wakeAgain = 10 * time.Minute

func (r *routeRecovery) answered(chat string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.stalled, chat)
}

// Stalled lists the chats that wait for a route.
func (r *routeRecovery) Stalled() map[string]NoRoute {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]NoRoute{}
	for chat, why := range r.stalled {
		out[chat] = *why
	}
	return out
}

// poke asks for a look soon, as after a sign-in or a quota change.
func (r *routeRecovery) poke() {
	r.mu.Lock()
	if r.look == nil {
		r.look = make(chan struct{}, 1)
	}
	look := r.look
	r.mu.Unlock()
	select {
	case look <- struct{}{}:
	default:
	}
}

// run looks each minute and when poked, until ctx ends.
func (r *routeRecovery) run(ctx context.Context) {
	r.poke()
	r.mu.Lock()
	look := r.look
	r.mu.Unlock()
	for {
		if err := r.check(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("look at the routes of chats", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-look:
		case <-time.After(time.Minute): // Quotas are read in real time too.
		}
	}
}

// check warns about accounts that are low or used up, clears warnings of those that
// recovered, and wakes stalled chats that can go on.
func (r *routeRecovery) check(ctx context.Context) error {
	errs := []error{r.warn()}
	r.mu.Lock()
	var due []string
	now := r.clock()
	for chat := range r.stalled {
		// A route that looked able but failed again is not tried at every look.
		if last, woken := r.woke[chat]; woken && now.Sub(last) < wakeAgain {
			continue
		}
		if r.eligible != nil && r.eligible(chat) {
			due = append(due, chat)
		}
	}
	r.mu.Unlock()
	slices.Sort(due)
	for _, chat := range due {
		if r.wake == nil {
			break
		}
		r.mu.Lock()
		if r.woke == nil {
			r.woke = map[string]time.Time{}
		}
		r.woke[chat] = now
		r.mu.Unlock()
		if err := r.wake(ctx, chat); err != nil {
			errs = append(errs, err)
			continue
		}
		r.answered(chat)
	}
	return errors.Join(errs...)
}

// level is how a window stands: "out", "low" or "" for fine. A window that began again
// since it was read is fine until it is read again.
func level(w windowState, now time.Time) string {
	if !w.ResetsAt.IsZero() && !w.ResetsAt.After(now) {
		return ""
	}
	switch left := 100 - w.UsedPercent; {
	case left <= 0:
		return "out"
	case left < cliagents.LowQuota:
		return "low"
	}
	return ""
}

type windowState struct {
	Name        string
	UsedPercent float64
	ResetsAt    time.Time
}

func (r *routeRecovery) warn() error {
	if r.status == nil {
		return nil
	}
	accounts, err := r.status()
	if err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.loadLocked(); err != nil {
		slog.Warn("read the route warnings", "error", err) // Written anew below.
	}
	now := r.clock()
	before := len(r.warned)
	changed := false
	seen := map[string]bool{}
	for _, status := range accounts {
		account := status.Account
		if !account.Enabled || account.ForChannels || !status.SignedIn {
			continue
		}
		if status.Quota.CheckedAt.IsZero() && !status.Quota.Blocked {
			// Not read yet, as after a start: what was warned about still holds.
			for key := range r.warned {
				if strings.HasPrefix(key, account.ID+"|") {
					seen[key] = true
				}
			}
			continue
		}
		needed := r.fixed != nil && r.fixed(account) || !slices.ContainsFunc(accounts, func(other cliagents.AccountStatus) bool {
			return other.Account.ID != account.ID && canGoOn(other, now)
		})
		partial := map[string]bool{}
		windows := []windowState{}
		for _, w := range status.Quota.Windows {
			windows = append(windows, windowState{w.Name, w.UsedPercent, w.ResetsAt})
			partial[w.Name] = ofSomeModels(account.CLI, w)
		}
		if status.Quota.Blocked && len(windows) == 0 {
			windows = append(windows, windowState{Name: "limit", UsedPercent: 100})
		}
		for _, w := range windows {
			key := account.ID + "|" + w.Name
			seen[key] = true
			state := level(w, now)
			was := r.warned[key]
			if state == was {
				continue
			}
			changed = true
			// While the account has other models left, the owner need not know.
			alone := needed && (!partial[w.Name] || !canGoOn(status, now))
			label := cliagents.Choices([]cliagents.AccountStatus{status}, nil, false, r.clock())
			name := account.Name
			if len(label) > 0 {
				name = label[0].Label
			}
			switch state {
			case "low":
				text := fmt.Sprintf("%s has %.0f%% of its %s limit left.", name, max(100-w.UsedPercent, 0), w.Name)
				if !w.ResetsAt.IsZero() {
					text += " It resets at " + ownerTime(w.ResetsAt) + "."
				}
				if was == "" {
					r.tellLocked(text, key, state, w, alone)
				}
			case "out":
				text := fmt.Sprintf("%s has used up its %s limit.", name, w.Name)
				if !needed {
					text += " Kami goes on with another account."
				}
				if !w.ResetsAt.IsZero() {
					text += " It resets at " + ownerTime(w.ResetsAt) + "."
				}
				r.tellLocked(text, key, state, w, alone)
			default:
				if r.publish != nil {
					r.publish("route.warning.cleared", map[string]any{"key": key, "account": account.ID, "window": w.Name})
				}
			}
			if state == "" {
				delete(r.warned, key)
			} else {
				r.warned[key] = state
			}
		}
	}
	// An account that went away, or whose window is no longer reported, is cleared.
	for key := range r.warned {
		if !seen[key] {
			delete(r.warned, key)
			changed = true
		}
	}
	if !changed && before == len(r.warned) {
		return nil
	}
	return r.saveLocked()
}

// ofSomeModels tells whether a window limits only some models of its account. Those of
// Antigravity are each for a group of models.
func ofSomeModels(cli cliagents.CLI, w driver.Window) bool { return w.Partial || cli == cliagents.Agy }

// canGoOn tells whether an account has something left for any model. One that was not read
// yet counts, since nothing speaks against it.
func canGoOn(s cliagents.AccountStatus, now time.Time) bool {
	return s.Account.Enabled && !s.Account.ForChannels && s.SignedIn && !s.Quota.Blocked &&
		!slices.ContainsFunc(s.Quota.Windows, func(w driver.Window) bool {
			return !ofSomeModels(s.Account.CLI, w) && level(windowState{w.Name, w.UsedPercent, w.ResetsAt}, now) == "out"
		})
}

// tellLocked shows a warning in the settings, and on the owner's devices if it needs them.
func (r *routeRecovery) tellLocked(text, key, level string, w windowState, alone bool) {
	if r.notice != nil && alone {
		if err := r.notice(text); err != nil {
			slog.Warn("warn about an account", "error", err)
		}
	}
	if r.publish != nil {
		r.publish("route.warning", map[string]any{"key": key, "level": level, "text": text, "window": w.Name, "resetsAt": w.ResetsAt})
	}
}

func (r *routeRecovery) loadLocked() error {
	if r.loaded {
		return nil
	}
	r.loaded, r.warned = true, map[string]string{}
	if r.path == "" {
		return nil
	}
	data, err := os.ReadFile(r.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, &r.warned)
}

func (r *routeRecovery) saveLocked() error {
	if r.path == "" {
		return nil
	}
	data, err := json.Marshal(r.warned)
	if err != nil {
		return err
	}
	return localstate.WritePrivate(r.path, data)
}
