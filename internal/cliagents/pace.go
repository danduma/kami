package cliagents

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"kami/internal/cliagents/driver"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// Capacity says in one word whether an account should get more work or less. Whoever chooses
// an agent sees it beside the account, and the numbers behind it as Pace.
type Capacity string

const (
	Spare           Capacity = "spare"   // much will be left when the limit begins again, and is then lost
	Steady          Capacity = "steady"  // it lasts about until then
	Tight           Capacity = "tight"   // it runs out before
	UsedUp          Capacity = "used_up" // nothing is left
	UnknownCapacity Capacity = "unknown" // no limit is known, as with API keys
)

const (
	spareForecast = 70.0 // percent used at the reset, up to which there is capacity to spare
	fewLeft       = 15.0 // percent left that are tight while the speed is not known
	hardlyAny     = 3.0  // percent left that are always tight
	earlyShare    = 0.05 // of a window, in which its speed says nothing yet
)

// Pace is how one limit is being used. A speed of 1 uses it up exactly when it begins again,
// and 2 in half of that time.
type Pace struct {
	Limit       string    `json:"limit"`
	Left        float64   `json:"left_percent"`
	ResetsAt    time.Time `json:"resets_at,omitzero"`
	ResetsIn    string    `json:"resets_in,omitempty"`
	Speed       *float64  `json:"speed,omitempty"`        // since the window began
	SpeedLately *float64  `json:"speed_lately,omitempty"` // in the last day, or hour of a short window
	RunsOutAt   time.Time `json:"runs_out_at,omitzero"`   // at the faster speed; absent if it lasts until the reset
	Capacity    Capacity  `json:"capacity"`
}

// windowLength reads the length from a window's name: "5h", "weekly opus", "30d". It is zero
// for one that does not say it, such as a budget.
func windowLength(name string) time.Duration {
	first, _, _ := strings.Cut(name, " ")
	const day = 24 * time.Hour
	switch first {
	case "daily":
		return day
	case "weekly":
		return 7 * day
	case "monthly":
		return 30 * day
	}
	if first == "" {
		return 0
	}
	count, err := strconv.Atoi(first[:len(first)-1])
	if err != nil || count <= 0 {
		return 0
	}
	switch first[len(first)-1] {
	case 'm':
		return time.Duration(count) * time.Minute
	case 'h':
		return time.Duration(count) * time.Hour
	case 'd':
		return time.Duration(count) * day
	}
	return 0
}

func paceOf(w driver.Window, lately *float64, checked, now time.Time) Pace {
	p := Pace{Limit: w.Name, Left: rounded(min(max(100-w.UsedPercent, 0), 100)), Capacity: Steady}
	if !w.ResetsAt.IsZero() && !w.ResetsAt.After(now) {
		p.Left = 100 // It has begun again since it was read, and will be read soon.
		return p
	}
	if !w.ResetsAt.IsZero() {
		p.ResetsAt, p.ResetsIn = w.ResetsAt, shortly(w.ResetsAt.Sub(now))
	}
	if p.Left <= 0 {
		p.Capacity = UsedUp
		return p
	}
	length := windowLength(w.Name)
	fastest, known := 0.0, false
	if length > 0 && !w.ResetsAt.IsZero() {
		if gone := 1 - float64(w.ResetsAt.Sub(checked))/float64(length); gone >= earlyShare {
			speed := w.UsedPercent / 100 / gone
			p.Speed, fastest, known = new(rounded(speed)), speed, true
		}
		if lately != nil {
			p.SpeedLately, fastest, known = new(rounded(*lately)), max(fastest, *lately), true
		}
	}
	if !known {
		if p.Left < fewLeft {
			p.Capacity = Tight
		}
		return p
	}
	forecast := w.UsedPercent + 100*fastest*float64(w.ResetsAt.Sub(checked))/float64(length)
	switch {
	case forecast >= 100:
		p.Capacity = Tight
		p.RunsOutAt = checked.Add(time.Duration((100 - w.UsedPercent) / 100 / fastest * float64(length))).UTC().Truncate(time.Minute)
	case p.Left < hardlyAny:
		p.Capacity = Tight
	case forecast <= spareForecast:
		p.Capacity = Spare
	}
	return p
}

func rounded(value float64) float64 { return math.Round(value*100) / 100 }

// shortly writes a time to wait in its two largest units, such as "2d 5h".
func shortly(wait time.Duration) string {
	minutes := int(wait.Round(time.Minute) / time.Minute)
	days, hours := minutes/(24*60), minutes/60%24
	switch {
	case days > 0:
		return strconv.Itoa(days) + "d " + strconv.Itoa(hours) + "h"
	case hours > 0:
		return strconv.Itoa(hours) + "h " + strconv.Itoa(minutes%60) + "m"
	}
	return strconv.Itoa(minutes) + "m"
}

// Paces returns how each limit of the account is being used.
func (s AccountStatus) Paces(now time.Time) []Pace {
	paces := make([]Pace, 0, len(s.Quota.Windows))
	for _, w := range s.Quota.Windows {
		paces = append(paces, s.pace(w, now))
	}
	return paces
}

func (s AccountStatus) pace(w driver.Window, now time.Time) Pace {
	var lately *float64
	if speed, known := s.lately[w.Name]; known {
		lately = &speed
	}
	return paceOf(w, lately, s.Quota.CheckedAt, now)
}

// Capacity sums the limits up that count for the account's usual model. until is when the
// limit that is tight or used up begins again, if that is known.
func (s AccountStatus) Capacity(now time.Time) (capacity Capacity, until time.Time) {
	model, _ := offered(s, "")
	if used, resets := spent(s, model, false, now); used {
		return UsedUp, resets
	}
	words := modelWords(s.Account.CLI, model)
	capacity = UnknownCapacity
	var longest time.Duration
	for _, w := range s.Quota.Windows {
		if kinds := kindsOf(s.Account.CLI, w); len(kinds) > 0 && !slices.ContainsFunc(kinds, func(kind []string) bool { return within(kind, words) }) {
			continue
		}
		pace := s.pace(w, now)
		if pace.Capacity == Tight || pace.Capacity == UsedUp {
			if capacity != Tight || pace.ResetsAt.After(until) {
				until = pace.ResetsAt
			}
			capacity = Tight
		}
		// What is left of a week counts for more than what is left of five hours.
		if length := windowLength(w.Name); capacity != Tight && (capacity == UnknownCapacity || length > longest) {
			capacity, longest = pace.Capacity, length
		}
	}
	return capacity, until
}

// Measurements of the limits, from which SpeedLately comes. They are kept through a restart,
// because the Host is replaced often and a week is long.

type measurement struct {
	At       time.Time `json:"at"`
	Used     float64   `json:"used"`
	ResetsAt time.Time `json:"resetsAt"`
}

const (
	measureApart = 10 * time.Minute
	measureKeep  = 25 * time.Hour
	latelyMost   = 24 * time.Hour
	latelyLeast  = time.Hour
)

// quotaHistory has the measurements of each account and window, oldest first.
type quotaHistory map[string]map[string][]measurement

func (h quotaHistory) add(account string, quota driver.Quota) bool {
	changed := false
	for _, w := range quota.Windows {
		if windowLength(w.Name) == 0 || w.ResetsAt.IsZero() {
			continue
		}
		list := h[account][w.Name]
		if len(list) > 0 {
			last := list[len(list)-1]
			if w.UsedPercent < last.Used-1 || w.ResetsAt.Sub(last.ResetsAt).Abs() > measureApart {
				list = nil // The window has begun again.
			} else if quota.CheckedAt.Sub(last.At) < measureApart {
				continue
			}
		}
		if h[account] == nil {
			h[account] = map[string][]measurement{}
		}
		h[account][w.Name] = append(slices.Clone(list), measurement{quota.CheckedAt, w.UsedPercent, w.ResetsAt})
		changed = true
	}
	if changed {
		h.prune(quota.CheckedAt)
	}
	return changed
}

// prune also ends what is known of accounts and windows that are gone.
func (h quotaHistory) prune(now time.Time) {
	for account, windows := range h {
		for name, list := range windows {
			list = slices.DeleteFunc(list, func(m measurement) bool { return now.Sub(m.At) > measureKeep })
			if windows[name] = list; len(list) == 0 {
				delete(windows, name)
			}
		}
		if len(windows) == 0 {
			delete(h, account)
		}
	}
}

// lately is the speed of each window in the last day, or a seventh of a shorter window. A
// window measured for too short a time has none.
func (h quotaHistory) lately(account string, quota driver.Quota) map[string]float64 {
	speeds := map[string]float64{}
	for _, w := range quota.Windows {
		list, length := h[account][w.Name], windowLength(w.Name)
		if len(list) == 0 || length == 0 || w.ResetsAt.Sub(list[0].ResetsAt).Abs() > measureApart {
			continue
		}
		back := min(max(length/7, latelyLeast), latelyMost)
		from := list[0]
		for _, m := range list {
			if quota.CheckedAt.Sub(m.At) >= back {
				from = m
			}
		}
		if span := quota.CheckedAt.Sub(from.At); span >= back/4 {
			speeds[w.Name] = max(w.UsedPercent-from.Used, 0) / 100 * float64(length) / float64(span)
		}
	}
	return speeds
}

func (f Folders) quotaHistory() string { return f.private("quota-history.json") }

func readQuotaHistory(path string) quotaHistory {
	history := quotaHistory{}
	data, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(data, &history)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("read how the agents' quotas were used", "error", err)
	}
	if err != nil || history == nil {
		return quotaHistory{} // It fills again within a day.
	}
	return history
}

func (h quotaHistory) save(path string) error {
	data, err := json.Marshal(h)
	if err != nil {
		return err
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(path)); err != nil {
		return err
	}
	return localstate.WritePrivate(path, data)
}

// Fresh returns the accounts after asking those that can work for their quota, all at the
// same time. What a CLI does not answer in time stays as it was.
func (a *Accounts) Fresh(ctx context.Context) ([]AccountStatus, error) {
	all, err := a.Status()
	if err != nil {
		return nil, err
	}
	saved, err := a.Installs.Store.Read()
	if err != nil {
		return nil, err
	}
	var asking sync.WaitGroup
	for _, status := range all {
		// One without any limit, such as an API key, has answered that already.
		if !status.Account.Enabled || !status.SignedIn || saved.Installed[status.Account.CLI].Version == "" || !status.Quota.Known && !status.Quota.CheckedAt.IsZero() {
			continue
		}
		asking.Go(func() { _, _ = a.Quota(ctx, status.Account.ID) }) // The status says if it failed.
	}
	asking.Wait()
	return a.Status()
}
