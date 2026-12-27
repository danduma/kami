package cliagents

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"kami/enginebridge"
	"kami/harness/clock"
	"kami/internal/cliagents/driver"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// pacing says when the loop looks at a CLI again. It also counts what others asked for,
// so an installation that failed when an account was added is tried again soon.
type pacing struct {
	failed int // times in a row
	next   time.Time
}

// Run keeps the CLIs that are in use up to date until ctx ends. Nobody has to ask for
// it, and there is no setting against it. Each CLI is updated by itself, so a slow
// download holds up no other.
func (i *Installs) Run(ctx context.Context) {
	for wait := i.timing.look; ; {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = i.timing.look
		clis, err := i.wanted()
		if err != nil {
			slog.Error("read which agents are in use", "error", err)
			wait = i.timing.retry
			continue
		}
		for _, cli := range clis {
			i.mu.Lock()
			due := i.jobs[cli] == nil && !time.Now().Before(i.pacing[cli].next)
			i.mu.Unlock()
			if due {
				_, _ = i.start(cli, false) // fails only when Kami ends
			}
		}
	}
}

// paceLocked plans the next look after one has ended.
func (i *Installs) paceLocked(cli CLI, err error) {
	if err == nil {
		i.pacing[cli] = pacing{next: time.Now().Add(i.timing.every)}
		return
	}
	if i.life.Err() != nil {
		return
	}
	slog.Warn("keep an agent up to date", "cli", cli, "error", err)
	before := i.pacing[cli].failed
	i.pacing[cli] = pacing{failed: before + 1, next: time.Now().Add(i.pause(err, before))}
}

// pause is how long to wait after a failure. Looking for a version costs nothing, so
// that is repeated steadily until the network is back. A download that fails again
// and again would fill the line, so its pauses grow.
func (i *Installs) pause(err error, before int) time.Duration {
	if !errors.As(err, new(passing)) && !errors.As(err, new(doubt)) {
		return i.timing.every // held, or something that waiting does not change
	}
	pause := i.timing.retry
	if errors.As(err, new(unreachable)) {
		return pause
	}
	for range before {
		pause = min(2*pause, i.timing.every)
	}
	return pause
}

// A release can also break after it was put to use: the vendor's server may change
// what it sends, or a part of the protocol that no check reaches may be wrong. Ordinary
// runs report their failures through Suspect, and a protocol error that repeats has
// the version checked again in a disposable home, which spends no quota. Only if
// that check fails for certain, and the version to go back to passes it in the same
// place, is the release blamed. Nothing a user asked for is ever replayed.

// suspicions is how many protocol errors of one version make it worth a check.
const suspicions = 2

type suspicion struct {
	version  string
	count    int
	last     string // the latest failure, for the reason
	checking bool
}

// pointsToRelease says whether a failure of an ordinary run can be the release's.
// Sign-in, quota, the network, the vendor's service and a task's own failure are
// not: they would fail the same way on any version.
func pointsToRelease(failure *enginebridge.Error) bool {
	return failure != nil && failure.Code == driver.ProtocolError
}

// Suspect is told of a failure of an ordinary run on a version. When protocol errors
// repeat, the version is checked in the background, and rolled back if it is broken.
// Processes that run meanwhile keep their leased binary.
func (i *Installs) Suspect(cli CLI, version string, failure *enginebridge.Error) {
	if version == "" || !pointsToRelease(failure) {
		return
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.closed {
		return
	}
	s := i.suspects[cli]
	if s == nil || s.version != version {
		s = &suspicion{version: version}
		i.suspects[cli] = s
	}
	s.count++
	s.last = failure.Message
	if s.count < suspicions || s.checking {
		return
	}
	s.checking = true
	observed := s.last
	i.working.Go(func() {
		rolled, err := i.verify(i.life, cli, version, observed)
		i.mu.Lock()
		defer i.mu.Unlock()
		s.checking, s.count = false, 0
		switch {
		case rolled:
			delete(i.suspects, cli)
			// Look for the next release soon; the held one is passed over.
			i.pacing[cli] = pacing{next: time.Now()}
		case err != nil && i.life.Err() == nil:
			slog.Warn("check an agent version after protocol errors", "cli", cli, "version", version, "error", err)
		}
	})
}

// verify checks a version that ordinary runs found fault with, and rolls it back if
// it is broken. It shares the installation lock, so no update runs meanwhile.
func (i *Installs) verify(ctx context.Context, cli CLI, version, observed string) (bool, error) {
	spec, err := SpecOf(cli)
	if err != nil {
		return false, err
	}
	stage := i.Folders.staging(string(cli))
	if err := durablefs.EnsureDirectory(stage); err != nil {
		return false, err
	}
	unlock, err := lockFile(ctx, filepath.Join(stage, "lock"))
	if err != nil {
		return false, err
	}
	defer unlock()
	installed, err := i.settled(cli)
	if err != nil || installed.Version != version {
		return false, err // Another version is in use by now.
	}
	target := i.goesBackTo(spec, installed)
	work := filepath.Join(stage, "probe")
	if err := errors.Join(os.RemoveAll(work), os.MkdirAll(work, 0o700)); err != nil {
		return false, err
	}
	defer func() { _ = os.RemoveAll(work) }()
	i.trying.Lock()
	defer i.trying.Unlock()
	failure := i.passes(ctx, spec, i.Folders.Install(cli, version), version, work)
	if failure == nil {
		slog.Info("an agent version passes its check despite protocol errors", "cli", cli, "version", version, "observed", observed)
		return false, nil
	}
	if ctx.Err() != nil || errors.As(failure, new(passing)) || errors.As(failure, new(doubt)) {
		return false, failure // Nothing certain.
	}
	if target != "" {
		if other := i.passes(ctx, spec, i.Folders.Install(cli, target), target, work); other != nil {
			return false, passing{fmt.Errorf("%w; but version %s does not pass now either: %w", failure, target, other)}
		}
	}
	reason := failure.Error()
	if observed != "" {
		reason += "; ordinary runs reported: " + observed
	}
	return i.rollBack(spec, version, target, reason)
}

// rollBack holds a version that is in use and goes back to target, or to none if
// there is no working version: then the CLI is unavailable, and accounts can use
// another route, while the update loop goes on looking for a newer release.
//
// Downgrades: each account's CLI keeps its own settings and conversations in its
// folder, which all versions share, and Kami does not know which of those files a
// newer version migrated. Isolating them by version or restoring only the affected
// non-secret configuration needs a per-driver list of configuration files and a
// snapshot taken before a new version first opens an account; neither exists yet.
// Credentials are never touched, so a login stays, and an old version that cannot
// read newer state fails a turn, which recovery answers with a fresh session.
func (i *Installs) rollBack(spec Spec, bad, target, reason string) (bool, error) {
	unlock, err := i.lockUses(spec.ID)
	if err != nil {
		return false, err
	}
	changed := false
	_, err = i.Store.Update(func(state *State) error {
		installed := state.Installed[spec.ID]
		if installed.Version != bad || i.goesBackTo(spec, installed) != target {
			return nil // Changed meanwhile.
		}
		installed.Version, installed.Previous = target, bad
		installed.Held, installed.Trial = held(installed.Held, bad), nil
		state.Installed[spec.ID] = installed
		changed = true
		return nil
	})
	unlock()
	if err != nil || !changed {
		return false, err
	}
	if target != "" {
		i.point(spec.ID, target)
	}
	record := Rollback{Version: bad, Restored: target, Reason: reason, At: clock.Now().UTC()}
	if err := i.saveRollback(spec.ID, record); err != nil {
		// agents.json already says it; only the reason would be lost.
		slog.Warn("save why an agent version was rolled back", "cli", spec.ID, "error", err)
	}
	i.report(Event{Name: "agent.update.held", CLI: spec.ID, Version: bad, Previous: target})
	event := Event{Name: RolledBack, CLI: spec.ID, Version: bad, Previous: target, Failure: reason}
	slog.Warn(event.Name, "cli", event.CLI, "version", event.Version, "restored", event.Previous, "reason", event.Failure)
	i.Tell(event)
	return true, nil
}

// Rollback is the last automatic rollback of a CLI. It is kept through a restart
// until another version is put to use.
type Rollback struct {
	Version  string    `json:"version"`            // held
	Restored string    `json:"restored,omitempty"` // in use since; empty if none was left
	Reason   string    `json:"reason"`
	At       time.Time `json:"at"`
}

func (i *Installs) rollbackFile(cli CLI) string {
	return i.Folders.private("rollbacks", string(cli)+".json")
}

func (i *Installs) saveRollback(cli CLI, record Rollback) error {
	data, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(i.rollbackFile(cli))); err != nil {
		return err
	}
	return localstate.WritePrivate(i.rollbackFile(cli), append(data, '\n'))
}

func (i *Installs) forgetRollback(cli CLI) {
	if err := os.Remove(i.rollbackFile(cli)); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("forget an agent rollback", "cli", cli, "error", err)
	}
}

// LastRollback returns the automatic rollback that the version in use comes from.
func (i *Installs) LastRollback(cli CLI) (Rollback, bool) {
	data, err := os.ReadFile(i.rollbackFile(cli))
	if err != nil {
		return Rollback{}, false
	}
	var record Rollback
	if json.Unmarshal(data, &record) != nil {
		return Rollback{}, false
	}
	state, err := i.Store.Read()
	if err != nil || state.Installed[cli].Version != record.Restored {
		return Rollback{}, false // Another version is in use by now.
	}
	return record, true
}

// Available says whether a CLI has a version to run. If not, a picker should choose
// another route; the update loop keeps trying to install one.
func (i *Installs) Available(cli CLI) error {
	state, err := i.Store.Read()
	if err != nil {
		return err
	}
	if state.Installed[cli].Version != "" {
		return nil
	}
	if record, found := i.LastRollback(cli); found {
		return NotInstalled{fmt.Errorf("%s %s was rolled back and no working version is left: %s", cli, record.Version, record.Reason)}
	}
	return NotInstalled{fmt.Errorf("%s is not installed", cli)}
}
