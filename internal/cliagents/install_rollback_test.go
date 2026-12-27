package cliagents

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/enginebridge"
	"kami/internal/cliagents/driver"
)

// breakable is a CLI that answers like good until breakVersion puts a file beside
// it, and then starts but breaks the protocol, as a release can once its vendor's
// server changes.
func breakable(good string) string {
	return `if [ -e "$(dirname "$0")/broken" ]; then read -r line; echo '{"id":1,"error":{"message":"unknown method"}}'; read -r end; exit 0; fi` + "\n" + good
}

func (c *computer) breakVersion(cli CLI, version string) {
	c.t.Helper()
	spec, _ := SpecOf(cli)
	program, err := spec.Program(c.folders.Install(cli, version), runtime.GOARCH)
	must(c.t, err)
	must(c.t, os.WriteFile(filepath.Join(filepath.Dir(program), "broken"), nil, 0o644))
}

func protocolError(message string) *enginebridge.Error {
	return &enginebridge.Error{Code: driver.ProtocolError, Message: message}
}

// suspect reports failures of ordinary runs and waits for what they start.
func suspect(i *Installs, cli CLI, version string, failures ...*enginebridge.Error) {
	for _, failure := range failures {
		i.Suspect(cli, version, failure)
	}
	i.working.Wait()
}

// completed is an ordinary run that worked on the version in use.
func (c *computer) completed(i *Installs, cli CLI) {
	c.t.Helper()
	use, err := i.Use(cli)
	must(c.t, err)
	must(c.t, use.Completed())
	use.Done()
}

func TestOnlyProtocolErrorsPointToARelease(t *testing.T) {
	for _, code := range []string{driver.SignInNeeded, driver.QuotaUsedUp, driver.RateLimited, driver.ModelUnavailable, driver.ContextFull, driver.NetworkDown,
		driver.Unavailable, driver.SessionMissing, driver.ExecutionFailed, driver.Crashed} {
		if pointsToRelease(&enginebridge.Error{Code: code}) {
			t.Errorf("%s points to the release", code)
		}
	}
	if pointsToRelease(nil) || !pointsToRelease(protocolError("x")) {
		t.Error("protocol errors")
	}
}

// Once a release is in use it breaks. Failures that are not the release's change
// nothing; repeated protocol errors have it checked, held and rolled back, also
// after a restart, while a running process keeps its binary. The next release is
// put to use again.
func TestABrokenReleaseIsRolledBack(t *testing.T) {
	both(t, func(t *testing.T, c *computer, cli CLI, publish func(string, string), good string) {
		publish("1.0.0", good)
		i := c.open()
		c.install(i, cli, "1.0.0")
		c.completed(i, cli)
		publish("1.1.0", breakable(good))
		c.update(i, cli, "1.1.0")
		running, err := i.Use(cli)
		must(t, err)
		c.names()

		c.breakVersion(cli, "1.1.0")
		suspect(i, cli, "1.1.0", &enginebridge.Error{Code: driver.SignInNeeded}, &enginebridge.Error{Code: driver.QuotaUsedUp},
			&enginebridge.Error{Code: driver.NetworkDown}, &enginebridge.Error{Code: driver.ExecutionFailed}, nil)
		suspect(i, cli, "1.0.0", protocolError("an old process"), protocolError("an old process"))
		suspect(i, cli, "1.1.0", protocolError("unexpected message"))
		same(t, "state before the protocol error repeats", c.installed(i, cli), Installed{Version: "1.1.0", Previous: "1.0.0", Worked: "1.0.0"})
		same(t, "events", c.names(), []string(nil))

		suspect(i, cli, "1.1.0", protocolError("unexpected message"))
		same(t, "state", c.installed(i, cli), Installed{Version: "1.0.0", Previous: "1.1.0", Worked: "1.0.0", Held: []string{"1.1.0"}})
		same(t, "events", c.names(), []string{"update.held 1.1.0", "update.rolledback 1.1.0"})
		record, found := i.LastRollback(cli)
		if !found || record.Version != "1.1.0" || record.Restored != "1.0.0" || !strings.Contains(record.Reason, "unknown method") || !strings.Contains(record.Reason, "unexpected message") {
			t.Errorf("rollback: %+v %t", record, found)
		}
		if next := i.pacing[cli].next; next.After(time.Now()) {
			t.Errorf("the next release is looked for at %s", next)
		}
		// The running process goes on with its binary until it ends.
		same(t, "outdated", running.Outdated(), true)
		if !exists(c.folders.Install(cli, "1.1.0")) {
			t.Error("the leased version was removed")
		}
		running.Done()
		c.using(i, cli, "1.0.0")

		i.Close()
		i = c.open()
		c.using(i, cli, "1.0.0")
		if again, found := i.LastRollback(cli); !found || again != record {
			t.Errorf("after a restart: %+v %t", again, found)
		}
		c.update(i, cli, "1.0.0") // The held release does not come back.

		publish("1.2.0", good)
		c.update(i, cli, "1.2.0")
		c.using(i, cli, "1.2.0")
		if _, found := i.LastRollback(cli); found {
			t.Error("the rollback is still reported")
		}
	})
}

func TestTheEventsOfARollback(t *testing.T) {
	c := newComputer(t)
	c.agy("1.0.0", goodAgy)
	i := c.open()
	c.install(i, Agy, "1.0.0")
	c.agy("1.1.0", breakable(goodAgy))
	c.update(i, Agy, "1.1.0")
	c.names()
	c.breakVersion(Agy, "1.1.0")
	suspect(i, Agy, "1.1.0", protocolError("a"), protocolError("b"))
	c.mu.Lock()
	events := slices.Clone(c.events)
	c.mu.Unlock()
	if len(events) != 2 {
		t.Fatalf("%+v", events)
	}
	same(t, "held", events[0], Event{Name: "agent.update.held", CLI: Agy, Version: "1.1.0", Previous: "1.0.0"})
	rolled := events[1]
	if rolled.Name != RolledBack || rolled.Version != "1.1.0" || rolled.Previous != "1.0.0" || !strings.Contains(rolled.Failure, "the opening handshake failed") || !strings.HasSuffix(rolled.Failure, "ordinary runs reported: b") {
		t.Errorf("%+v", rolled)
	}
}

// A version that passes its check in a disposable home is not blamed for protocol
// errors of ordinary runs; they may be a task's own.
func TestAVersionThatPassesItsCheckStays(t *testing.T) {
	c := newComputer(t)
	c.codex("1.0.0", goodCodex)
	i := c.open()
	c.install(i, Codex, "1.0.0")
	c.codex("1.1.0", goodCodex)
	c.update(i, Codex, "1.1.0")
	c.names()
	for range 3 {
		suspect(i, Codex, "1.1.0", protocolError("x"), protocolError("x"))
	}
	same(t, "state", c.installed(i, Codex), Installed{Version: "1.1.0", Previous: "1.0.0"})
	same(t, "events", c.names(), []string(nil))
}

// When the version to go back to fails the same way, the computer or Kami is the
// reason, not the release.
func TestNoRollbackWhenTheOtherVersionFailsToo(t *testing.T) {
	c := newComputer(t)
	c.codex("1.0.0", breakable(goodCodex))
	i := c.open()
	c.install(i, Codex, "1.0.0")
	c.codex("1.1.0", breakable(goodCodex))
	c.update(i, Codex, "1.1.0")
	c.names()
	c.breakVersion(Codex, "1.0.0")
	c.breakVersion(Codex, "1.1.0")
	suspect(i, Codex, "1.1.0", protocolError("x"), protocolError("x"))
	same(t, "state", c.installed(i, Codex), Installed{Version: "1.1.0", Previous: "1.0.0"})
	same(t, "events", c.names(), []string(nil))
}

// With no working version to go back to, the CLI becomes unavailable, so that a
// picker chooses another route, and the updater installs the next release.
func TestABrokenOnlyVersionLeavesTheCLIUnavailable(t *testing.T) {
	c := newComputer(t)
	c.agy("1.0.0", breakable(goodAgy))
	i := c.open()
	c.install(i, Agy, "1.0.0")
	must(t, i.Available(Agy))
	c.names()
	c.breakVersion(Agy, "1.0.0")
	suspect(i, Agy, "1.0.0", protocolError("x"), protocolError("x"))
	same(t, "state", c.installed(i, Agy), Installed{Previous: "1.0.0", Held: []string{"1.0.0"}})
	same(t, "events", c.names(), []string{"update.held 1.0.0", "update.rolledback 1.0.0"})
	err := i.Available(Agy)
	if !errors.As(err, new(NotInstalled)) || !strings.Contains(err.Error(), "rolled back") {
		t.Errorf("available: %v", err)
	}
	if _, err := i.Use(Agy); err == nil {
		t.Error("a process can still start")
	}
	i.Close()
	i = c.open()
	if err := i.Available(Agy); err == nil || !strings.Contains(err.Error(), "rolled back") {
		t.Errorf("after a restart: %v", err)
	}
	// The loop does not take it back by itself.
	if version, err := i.Update(t.Context(), Agy); err == nil || version != "" {
		t.Errorf("%q %v", version, err)
	}
	c.agy("1.1.0", goodAgy)
	c.update(i, Agy, "1.1.0")
	must(t, i.Available(Agy))
	c.using(i, Agy, "1.1.0")
}

type fakeConn struct {
	driver.Conn
	events chan driver.Event
}

func (f fakeConn) Events() <-chan driver.Event { return f.events }

func TestWatchReleasePassesEventsOn(t *testing.T) {
	inner := fakeConn{events: make(chan driver.Event, 4)}
	var suspected []string
	conn := watchRelease(inner, func(failure *enginebridge.Error) { suspected = append(suspected, failure.Code) })
	sent := []driver.Event{
		{Kind: driver.Text, Text: "a"},
		{Kind: driver.TurnEnded, Failure: protocolError("x")},
		{Kind: driver.TurnEnded, Failure: &enginebridge.Error{Code: driver.QuotaUsedUp}},
		{Kind: driver.Exited, Failure: protocolError("x")},
	}
	for _, event := range sent {
		inner.events <- event
	}
	close(inner.events)
	var got []driver.Event
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		select {
		case event, open := <-conn.Events():
			if !open {
				same(t, "events", len(got), len(sent))
				for index := range got {
					same(t, "event", got[index].Kind, sent[index].Kind)
				}
				// The suspect decides what counts; only ended turns are reported.
				same(t, "suspected", suspected, []string{driver.ProtocolError, driver.QuotaUsedUp})
				return
			}
			got = append(got, event)
		case <-ctx.Done():
			t.Fatal("the events were not closed")
		}
	}
}

// unclean answers like goodAgy and then has to be killed.
const unclean = `read -r line; echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}'; trap '' TERM; while :; do sleep 1; done`

// A version that has to be killed after its check is blamed only when the one in use
// ends cleanly, and then only as a doubt.
func TestACandidateThatMustBeKilled(t *testing.T) {
	t.Run("the version in use ends cleanly", func(t *testing.T) {
		t.Parallel()
		c := newComputer(t)
		c.agy("1.0.0", goodAgy)
		i := c.open()
		c.install(i, Agy, "1.0.0")
		c.agy("1.1.0", unclean)
		version, err := i.Update(t.Context(), Agy)
		if version != "1.0.0" || !errors.Is(err, driver.ErrUncleanShutdown) || !errors.As(err, new(doubt)) {
			t.Fatalf("%q %v", version, err)
		}
		same(t, "state", c.installed(i, Agy), Installed{Version: "1.0.0", Trial: &Trial{Version: "1.1.0", Failures: 1}})
	})
	t.Run("no version ends cleanly", func(t *testing.T) {
		t.Parallel()
		c := newComputer(t)
		c.agy("1.0.0", unclean)
		i := c.open()
		c.install(i, Agy, "1.0.0")
		c.agy("1.1.0", unclean)
		c.update(i, Agy, "1.1.0")
	})
}
