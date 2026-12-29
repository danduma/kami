package cliagents

import (
	"os"
	"testing"
	"time"

	"kami/internal/cliagents/driver"
)

func TestPace(t *testing.T) {
	now := pickTime
	hours := func(n float64) time.Time { return now.Add(time.Duration(n * float64(time.Hour))) }
	fast := 3.0
	for name, test := range map[string]struct {
		window   driver.Window
		lately   *float64
		capacity Capacity
		speed    float64 // 0 if it is not known
		out      time.Time
	}{
		"half of the week gone, a fifth used":    {driver.Window{Name: "weekly", UsedPercent: 20, ResetsAt: hours(84)}, nil, Spare, 0.4, time.Time{}},
		"half of the week gone, 45% used":        {driver.Window{Name: "weekly", UsedPercent: 45, ResetsAt: hours(84)}, nil, Steady, 0.9, time.Time{}},
		"half of the week gone, 80% used":        {driver.Window{Name: "weekly", UsedPercent: 80, ResetsAt: hours(84)}, nil, Tight, 1.6, hours(21)},
		"little used until a day of hard work":   {driver.Window{Name: "weekly", UsedPercent: 40, ResetsAt: hours(84)}, &fast, Tight, 0.8, hours(33.6)},
		"little left, but it begins again soon":  {driver.Window{Name: "weekly", UsedPercent: 90, ResetsAt: hours(1.68)}, nil, Steady, 0.91, time.Time{}},
		"next to nothing left":                   {driver.Window{Name: "weekly", UsedPercent: 98, ResetsAt: hours(0.1)}, nil, Tight, 0.98, time.Time{}},
		"nothing left":                           {driver.Window{Name: "weekly", UsedPercent: 100, ResetsAt: hours(84)}, nil, UsedUp, 0, time.Time{}},
		"it has just begun":                      {driver.Window{Name: "5h Gemini Models", UsedPercent: 4, ResetsAt: hours(4.9)}, nil, Steady, 0, time.Time{}},
		"it has begun again since it was read":   {driver.Window{Name: "5h", UsedPercent: 100, ResetsAt: hours(-1)}, nil, Steady, 0, time.Time{}},
		"a budget with much left":                {driver.Window{Name: "budget", UsedPercent: 20, ResetsAt: hours(84)}, nil, Steady, 0, time.Time{}},
		"a budget with little left":              {driver.Window{Name: "budget", UsedPercent: 90, ResetsAt: hours(84)}, nil, Tight, 0, time.Time{}},
		"a limit that does not say when it ends": {driver.Window{Name: "weekly", UsedPercent: 50}, nil, Steady, 0, time.Time{}},
	} {
		t.Run(name, func(t *testing.T) {
			pace := paceOf(test.window, test.lately, now, now)
			speed := 0.0
			if pace.Speed != nil {
				speed = *pace.Speed
			}
			if pace.Capacity != test.capacity || speed != test.speed || pace.RunsOutAt.Sub(test.out).Abs() > time.Minute {
				t.Errorf("%+v, speed %v", pace, speed)
			}
		})
	}
	same(t, "a time to wait", []string{shortly(53*time.Hour + 5*time.Minute), shortly(95 * time.Minute), shortly(20 * time.Second)}, []string{"2d 5h", "1h 35m", "0m"})
}

func TestCapacityOfAnAccount(t *testing.T) {
	now := pickTime.Add(-2 * time.Hour) // when ready says that it was measured
	for name, test := range map[string]struct {
		status   AccountStatus
		capacity Capacity
	}{
		"no limit is known":                           {ready(OpenCode, "a"), UnknownCapacity},
		"the week counts for more than five hours":    {ready(Codex, "a", window("5h", 45, 0), window("weekly", 10, 82)), Spare},
		"unless the five hours run out":               {ready(Codex, "a", window("5h", 90, 0), window("weekly", 10, 82)), Tight},
		"a week that runs out":                        {ready(Codex, "a", window("5h", 1, 0), window("weekly", 80, 82)), Tight},
		"a limit of another model":                    {ready(Claude, "a", window("weekly", 10, 82), ofModel("weekly sonnet", 95, 82)), Spare},
		"a limit of the usual model":                  {ready(Claude, "a", window("weekly", 10, 82), ofModel("weekly opus", 90, 82)), Tight},
		"a group of agy that the usual one is not in": {ready(Agy, "a", window("weekly Gemini Models", 10, 82), window("weekly Claude and GPT models", 90, 82)), Spare},
		"nothing left":                                {blocked(ready(Codex, "a", window("weekly", 100, 82))), UsedUp},
	} {
		t.Run(name, func(t *testing.T) {
			for i, w := range test.status.Quota.Windows {
				if w.ResetsAt.IsZero() {
					test.status.Quota.Windows[i].ResetsAt = now.Add(150 * time.Minute)
				}
			}
			if got, _ := test.status.Capacity(now); got != test.capacity {
				t.Errorf("%s, not %s: %+v", got, test.capacity, test.status.Paces(now))
			}
		})
	}
}

func TestQuotaHistory(t *testing.T) {
	history, start, resets := quotaHistory{}, pickTime, pickTime.Add(5*24*time.Hour)
	read := func(after time.Duration, used float64) driver.Quota {
		quota := driver.Quota{Known: true, CheckedAt: start.Add(after), Windows: []driver.Window{{Name: "weekly", UsedPercent: used, ResetsAt: resets}}}
		history.add("a", quota)
		return quota
	}
	quota := read(0, 10)
	same(t, "speeds after one reading", len(history.lately("a", quota)), 0)
	read(time.Minute, 10)
	same(t, "readings in a minute", len(history["a"]["weekly"]), 1)
	same(t, "speeds after an hour", len(history.lately("a", read(time.Hour, 12))), 0)
	// 10% in 12 hours are 140% in a week.
	same(t, "the speed of half a day", rounded(history.lately("a", read(12*time.Hour, 20))["weekly"]), 1.4)
	// Only the last day counts: from 20% to 21%.
	same(t, "the speed of the last day", rounded(history.lately("a", read(36*time.Hour, 21))["weekly"]), 0.07)
	same(t, "what is kept", len(history["a"]["weekly"]), 2)

	path := t.TempDir() + "/agents/history.json"
	must(t, history.save(path))
	same(t, "the speed after a restart", readQuotaHistory(path).lately("a", read(36*time.Hour, 21)), history.lately("a", read(36*time.Hour, 21)))
	must(t, os.WriteFile(path, []byte("{broken"), 0o600))
	same(t, "a broken file", len(readQuotaHistory(path)), 0)

	resets = resets.Add(7 * 24 * time.Hour)
	same(t, "speeds in a new week", len(history.lately("a", read(48*time.Hour, 1))), 0)
	same(t, "readings of the new week", len(history["a"]["weekly"]), 1)
	history.prune(start.Add(100 * time.Hour))
	same(t, "accounts that nobody reads any more", len(history), 0)
}

func TestTheQuotaIsMeasuredThoughNobodyUsesIt(t *testing.T) {
	timing := slowly
	timing.look, timing.pace, timing.retry = 20*time.Millisecond, 200*time.Millisecond, 100*time.Millisecond
	p := newPeople(t, timing)
	id := p.known()
	p.write(id, "used", "33") // used outside of Kami
	eventually(t, "the next measurement", func() bool { return p.status(id).Quota.Windows[0].UsedPercent == 33 })
	if len(readQuotaHistory(p.folders.quotaHistory())[id]["5h"]) == 0 {
		t.Error("nothing was kept")
	}
}

func TestFreshAsksThoseThatCanWork(t *testing.T) {
	p := newPeople(t, slowly)
	id := p.known()
	p.write(id, "used", "70")
	p.accounts.mu.Lock()
	p.accounts.states[id].quota.CheckedAt = time.Now().Add(-time.Hour)
	p.accounts.mu.Unlock()
	all, err := p.accounts.Fresh(t.Context())
	if err != nil || len(all) != 1 || all[0].Quota.Windows[0].UsedPercent != 70 {
		t.Errorf("%+v %v", all, err)
	}
}
