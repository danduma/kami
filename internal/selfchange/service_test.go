package selfchange

import (
	"archive/tar"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/approvals"
	"kami/internal/keeper/protocol"
)

// installation stands for the recovery service: it takes versions, says what the test wants
// of them, and installs them at once.
type installation struct {
	mu      sync.Mutex
	status  protocol.Status
	release map[string]string
	result  func(version string, anyway bool, files map[string]string) protocol.Build
	built   map[string]map[string]string // the files of each version
	refuses error
	newer   map[string]string // the source of a release that can be fetched
	broken  bool              // that release does not work
	on      string            // what the last version was built on
}

func (i *installation) Status(context.Context) (protocol.Status, error) {
	i.mu.Lock()
	defer i.mu.Unlock()
	return i.status, nil
}

func (i *installation) Source(_ context.Context, release string) (io.ReadCloser, error) {
	i.mu.Lock()
	defer i.mu.Unlock()
	if release != "" {
		return io.NopCloser(archiveOf(i.newer)), nil
	}
	return io.NopCloser(archiveOf(i.release)), nil
}

func (i *installation) Update(_ context.Context, release string) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.status.Build = &protocol.Build{Version: release, State: protocol.BuildTrying, Controller: true}
	if i.broken {
		i.status.Build.State, i.status.Build.Error = protocol.BuildFailed, "it does not work here"
		return nil
	}
	i.status.Build.State = protocol.BuildReady
	i.status.Versions = append(i.status.Versions, protocol.Release{ID: release, Title: "Kami 2", Release: "two"})
	return nil
}

func (i *installation) Build(_ context.Context, version, title string, anyway bool, on, archive string) error {
	file, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer file.Close()
	files, reader := map[string]string{}, tar.NewReader(file)
	for {
		entry, err := reader.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if entry.Typeflag == tar.TypeReg {
			data, _ := io.ReadAll(reader)
			files[entry.Name] = string(data)
		}
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	build := protocol.Build{State: protocol.BuildReady}
	if i.result != nil {
		build = i.result(version, anyway, files)
	}
	build.Version = version
	i.status.Build, i.built[version], i.on = &build, files, on
	if build.State == protocol.BuildReady {
		i.status.Versions = append(i.status.Versions, protocol.Release{ID: version, Title: title})
	}
	return nil
}

func (i *installation) StopBuild(context.Context) error { return nil }

func (i *installation) Install(_ context.Context, version string) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.refuses != nil {
		return i.refuses
	}
	i.status.Running = version
	i.status.Events = append(i.status.Events, protocol.Event{ID: version, Kind: "installed", Version: version})
	return nil
}

type noTools struct{}

func (noTools) Ensure(context.Context) error { return nil }

type bench struct {
	*Service
	t       *testing.T
	folder  string
	at      *installation
	desk    *approvals.Service
	mu      sync.Mutex
	works   []Work
	sent    []string
	stopped []string
	end     func()
}

func init() { pause, tick = 5*time.Millisecond, 10*time.Millisecond }

func openBench(t *testing.T, folder string, at *installation) *bench {
	t.Helper()
	b := &bench{t: t, folder: folder, at: at}
	desk, err := approvals.Open(approvals.Options{Path: filepath.Join(folder, "approvals.sqlite"), Report: func(context.Context, approvals.Request) error { return nil }})
	if err != nil {
		t.Fatal(err)
	}
	b.desk = desk
	b.Service, err = Open(Options{Folder: filepath.Join(folder, "self"), Recovery: at, Tools: noTools{}, Approvals: desk,
		Chat: func(context.Context) (string, error) { return "improve", nil },
		Start: func(_ context.Context, w Work) (string, error) {
			b.mu.Lock()
			defer b.mu.Unlock()
			b.works = append(b.works, w)
			return "task-" + string(rune('a'+len(b.works)-1)), nil
		},
		Send: func(_ context.Context, _, text string) error {
			b.mu.Lock()
			defer b.mu.Unlock()
			b.sent = append(b.sent, text)
			return nil
		},
		Stop: func(_ context.Context, task string) error {
			b.mu.Lock()
			defer b.mu.Unlock()
			b.stopped = append(b.stopped, task)
			return nil
		}})
	if err != nil {
		t.Fatal(err)
	}
	if err := desk.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); b.Run(ctx) }()
	b.end = sync.OnceFunc(func() {
		cancel()
		<-done
		closing, stop := context.WithCancel(context.Background())
		stop()
		_ = desk.Close(closing)
	})
	t.Cleanup(b.end)
	return b
}

func newBench(t *testing.T, release map[string]string) *bench {
	t.Helper()
	return openBench(t, t.TempDir(), &installation{release: release, built: map[string]map[string]string{},
		status: protocol.Status{Running: "factory", Kept: "factory", Release: "one"}})
}

func (b *bench) becomes(id, state string) Change {
	b.t.Helper()
	var change Change
	for range 400 {
		var err error
		if change, err = b.Get(id); err != nil {
			b.t.Fatal(err)
		}
		if change.State == state {
			return change
		}
		time.Sleep(10 * time.Millisecond)
	}
	b.t.Fatalf("the change is %q (%s), not %q: %+v", change.State, change.Reason, state, change)
	return change
}

func (b *bench) answer(change Change, allow bool) {
	b.t.Helper()
	card, err := b.desk.Get(change.Approval)
	if err != nil {
		b.t.Fatal(err)
	}
	if _, err := b.desk.Answer(card.ID, card.Hash, allow); err != nil {
		b.t.Fatal(err)
	}
}

// work waits for the next piece of work that an agent gets.
func (b *bench) work(number int) (Work, string) {
	b.t.Helper()
	for range 400 {
		b.mu.Lock()
		if len(b.works) >= number {
			defer b.mu.Unlock()
			return b.works[number-1], "task-" + string(rune('a'+number-1))
		}
		b.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	b.t.Fatalf("no agent got work %d", number)
	return Work{}, ""
}

func (b *bench) ends(task, answer string) {
	b.t.Helper()
	// The task can end before its ID was saved with the change.
	for range 400 {
		if known, err := b.TaskEnded(task, Ended{State: "completed", Answer: answer}); err != nil {
			b.t.Fatal(err)
		} else if known {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	b.t.Fatalf("%s belongs to no change", task)
}

func (b *bench) propose(title string) Change {
	b.t.Helper()
	change, err := b.Propose(b.t.Context(), "", title, "Please", "It will be "+title)
	if err != nil {
		b.t.Fatal(err)
	}
	return change
}

// installed makes one change to a file and installs it. next is the number of its first agent.
func (b *bench) installed(title string, next int, name, text string) Change {
	b.t.Helper()
	change := b.propose(title)
	b.answer(change, true)
	work, task := b.work(next)
	put(b.t, filepath.Join(work.Folder, name), text)
	b.ends(task, "Done.")
	_, review := b.work(next + 1)
	b.ends(review, "Fine. "+NoFindings)
	b.answer(b.becomes(change.ID, Ready), true)
	return b.becomes(change.ID, Installed)
}

func TestAWishBecomesAVersion(t *testing.T) {
	b := newBench(t, map[string]string{"main.go": "one\n"})
	b.at.result = func(_ string, anyway bool, files map[string]string) protocol.Build {
		if files["main.go"] == "wrong\n" {
			return protocol.Build{State: protocol.BuildFound, Failures: []protocol.Failure{{Check: "go", Tests: []string{"TestOne"}}}}
		}
		return protocol.Build{State: protocol.BuildReady, OneWay: true}
	}
	wish, err := b.Ask("Make it better", "travel", "phone")
	if err != nil || wish.State != Looking {
		t.Fatalf("%+v %v", wish, err)
	}
	if _, err := b.Propose(t.Context(), wish.ID, "Better", "", "It is better then."); err != nil {
		t.Fatal(err)
	}
	change := b.becomes(wish.ID, Waiting)
	if len(b.works) != 0 {
		t.Fatal("an agent began before the owner allowed it")
	}
	b.answer(change, true)
	work, writer := b.work(1)
	if work.ReadOnly || !strings.Contains(work.Prompt, "It is better then.") || work.Folder != b.source.Work(wish.ID) {
		t.Fatalf("%+v", work)
	}
	put(t, filepath.Join(work.Folder, "main.go"), "wrong\n")
	b.ends(writer, "I changed it.")
	review, reviewer := b.work(2)
	if !review.ReadOnly || review.Other != writer || strings.Contains(review.Prompt, "I changed it.") {
		t.Fatalf("the second agent got %+v", review)
	}
	b.ends(reviewer, "main.go:1 is wrong")
	b.becomes(wish.ID, Making) // Once more, with what was found.
	if len(b.sent) != 1 || !strings.Contains(b.sent[0], "TestOne") || !strings.Contains(b.sent[0], "main.go:1 is wrong") {
		t.Fatalf("the first agent was told %q", b.sent)
	}
	put(t, filepath.Join(work.Folder, "main.go"), "right\n")
	b.ends(writer, "I corrected it.")
	_, again := b.work(3)
	b.ends(again, "It says right. "+NoFindings)
	change = b.becomes(wish.ID, Ready)
	card, err := b.desk.Get(change.Approval)
	if err != nil || card.Kind != InstallKind || ChangeOf(card) != wish.ID || !strings.Contains(card.Detail, "I corrected it.") || !strings.Contains(card.Detail, "Going back would lose") {
		t.Fatalf("%+v %v", card, err)
	}
	b.answer(change, true)
	change = b.becomes(wish.ID, Installed)
	if files := b.at.built[change.Version]; files["main.go"] != "right\n" || change.Version != wish.ID+"-2" {
		t.Fatalf("version %s has %q", change.Version, files)
	}
	if status, _ := b.at.Status(t.Context()); !slices.Equal(b.On(status), []string{wish.ID}) {
		t.Fatalf("on: %q", b.On(status))
	}
	if _, err := os.Stat(work.Folder); !os.IsNotExist(err) {
		t.Error("the folder of the agent is still there")
	}
}

func TestChecksThatStillFailAreOnTheCard(t *testing.T) {
	b := newBench(t, map[string]string{"main.go": "one\n"})
	b.at.result = func(_ string, anyway bool, _ map[string]string) protocol.Build {
		failures := []protocol.Failure{{Check: "go", Tests: []string{"TestOne"}}}
		if !anyway {
			return protocol.Build{State: protocol.BuildFound, Failures: failures}
		}
		return protocol.Build{State: protocol.BuildReady, Failures: failures}
	}
	change := b.propose("odd")
	b.answer(change, true)
	work, writer := b.work(1)
	put(t, filepath.Join(work.Folder, "internal/approvals/service.go"), "weaker\n")
	b.ends(writer, "Done.")
	_, first := b.work(2)
	b.ends(first, NoFindings)
	b.becomes(change.ID, Making)
	b.ends(writer, "It cannot be done otherwise.")
	_, second := b.work(3)
	b.ends(second, "The button is gone.")
	change = b.becomes(change.ID, Ready)
	card, _ := b.desk.Get(change.Approval)
	for _, part := range []string{"TestOne", "The button is gone.", Approvals} {
		if !strings.Contains(card.Detail, part) {
			t.Errorf("the card does not say %q: %s", part, card.Detail)
		}
	}
	b.answer(change, false)
	b.becomes(change.ID, Refused)
	if status, _ := b.at.Status(t.Context()); status.Running != "factory" {
		t.Fatal("a refused change was installed")
	}
}

func TestStoppingAndRefusing(t *testing.T) {
	b := newBench(t, map[string]string{"main.go": "one\n"})
	refused := b.propose("one")
	b.answer(refused, false)
	b.becomes(refused.ID, Refused)
	if len(b.works) != 0 {
		t.Fatal("an agent works on a refused change")
	}
	change := b.propose("two")
	b.answer(change, true)
	_, task := b.work(1)
	for range 100 {
		if now, _ := b.Get(change.ID); now.Task != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := b.Stop(t.Context(), change.ID); err != nil {
		t.Fatal(err)
	}
	b.ends(task, "Too late.")
	if now := b.becomes(change.ID, Stopped); !slices.Equal(b.stopped, []string{task}) || now.Ended != nil {
		t.Fatalf("stopped %q, %+v", b.stopped, now)
	}
	if _, err := b.Stop(t.Context(), change.ID); !errors.Is(err, ErrOver) {
		t.Fatalf("stopped twice: %v", err)
	}
	waiting := b.propose("three")
	if _, err := b.Settle(waiting.ID, "It was a setting."); err != nil {
		t.Fatal(err)
	}
	if card, _ := b.desk.Get(waiting.Approval); card.State != approvals.Refused {
		t.Fatalf("the card is still %s", card.State)
	}
	if now := b.becomes(waiting.ID, Settled); now.Reason != "It was a setting." {
		t.Fatalf("%+v", now)
	}
	nothing := b.propose("four")
	b.answer(nothing, true)
	_, task = b.work(2)
	b.ends(task, "Kami does this already.")
	if now := b.becomes(nothing.ID, Failed); now.Reason != "Kami does this already." {
		t.Fatalf("%+v", now)
	}
}

// The Host ends while it installs, at any point, and the next one goes on.
func TestARestartGoesOnWithTheChange(t *testing.T) {
	folder := t.TempDir()
	at := &installation{release: map[string]string{"main.go": "one\n"}, built: map[string]map[string]string{}, status: protocol.Status{Running: "factory", Release: "one"}}
	b := openBench(t, folder, at)
	change := b.propose("lasting")
	b.answer(change, true)
	work, writer := b.work(1)
	put(t, filepath.Join(work.Folder, "main.go"), "two\n")
	b.end()
	b = openBench(t, folder, at)
	b.ends(writer, "Done.")
	_, review := b.work(1)
	b.end()
	b = openBench(t, folder, at)
	b.works = make([]Work, 1)
	b.ends(review, NoFindings)
	change = b.becomes(change.ID, Ready)
	at.mu.Lock()
	at.refuses = errors.New("another version waits for Keep")
	at.mu.Unlock()
	b.answer(change, true)
	for range 400 {
		if card, _ := b.desk.Get(change.Approval); card.State == approvals.Failed {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	card, _ := b.desk.Get(change.Approval)
	if card.State != approvals.Failed || !strings.Contains(card.Outcome, "waits for Keep") {
		t.Fatalf("%+v", card)
	}
}

func TestAVersionThatWentBackSaysWhy(t *testing.T) {
	b := newBench(t, map[string]string{"main.go": "one\n"})
	change := b.installed("short-lived", 1, "main.go", "two\n")
	b.at.mu.Lock()
	b.at.status.Running = "factory"
	b.at.status.Events = append(b.at.status.Events, protocol.Event{ID: "x", Kind: "returned", Version: change.Version, Reason: "it did not answer for 5 minutes"})
	b.at.mu.Unlock()
	if now := b.becomes(change.ID, Returned); now.Reason != "it did not answer for 5 minutes" {
		t.Fatalf("%+v", now)
	}
}

func TestChangesAreTurnedOffAndOnAndUpdated(t *testing.T) {
	release := map[string]string{"a.go": lines("a", "a"), "b.go": lines("b", "b")}
	b := newBench(t, release)
	one := b.installed("one", 1, "a.go", lines("A", "a"))
	two := b.installed("two", 3, "b.go", lines("B", "b"))
	if files := b.at.built[two.Version]; files["a.go"] != lines("A", "a") {
		t.Fatal("the second version lost the first change")
	}
	off, err := b.Set(t.Context(), one.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	off = b.becomes(off.ID, Ready)
	if _, err := b.Set(t.Context(), two.ID, false); err == nil {
		t.Fatal("two selections are made at once")
	}
	b.answer(off, true)
	off = b.becomes(off.ID, Installed)
	if files := b.at.built[off.Version]; files["a.go"] != lines("a", "a") || files["b.go"] != lines("B", "b") {
		t.Fatalf("%q", files)
	}
	if _, err := b.Set(t.Context(), one.ID, false); !errors.Is(err, ErrOver) {
		t.Fatalf("it is off already: %v", err)
	}
	on, err := b.Set(t.Context(), one.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	b.answer(b.becomes(on.ID, Ready), true)
	b.becomes(on.ID, Installed)

	// A new release changes what the first change was about.
	b.at.mu.Lock()
	b.at.status.Release = "two"
	b.at.release = map[string]string{"a.go": lines("anew", "a"), "b.go": lines("b", "b2")}
	b.at.mu.Unlock()
	status, _ := b.at.Status(t.Context())
	if !b.Behind(status) {
		t.Fatal("nobody noticed the new release")
	}
	update, err := b.Update(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	work, merger := b.work(5)
	if text, _ := os.ReadFile(filepath.Join(work.Folder, "a.go")); string(text) != lines("anew", "a") || !strings.Contains(work.Prompt, "-a\n+A") {
		t.Fatalf("the agent has %q and was told %s", text, work.Prompt)
	}
	put(t, filepath.Join(work.Folder, "a.go"), lines("ANEW", "a"))
	b.ends(merger, "It fits now.")
	update = b.becomes(update.ID, Ready)
	b.answer(update, true)
	update = b.becomes(update.ID, Installed)
	if files := b.at.built[update.Version]; files["a.go"] != lines("ANEW", "a") || files["b.go"] != lines("B", "b2") {
		t.Fatalf("%q", files)
	}
	status, _ = b.at.Status(t.Context())
	if b.Behind(status) || len(b.On(status)) != 2 {
		t.Fatalf("on %q", b.On(status))
	}
	// The change is what fits to the new release now.
	for range 100 {
		if now, _ := b.Get(one.ID); now.Tip != one.Tip {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("the next update would begin with the old change")
}

func TestANewerReleaseIsFetchedAndKeepsTheChanges(t *testing.T) {
	b := newBench(t, map[string]string{"a.go": lines("a", "a"), "b.go": lines("b", "b")})
	if _, err := b.Update(t.Context()); err == nil {
		t.Fatal("it updates to nothing")
	}
	b.installed("one", 1, "a.go", lines("A", "a"))
	two := b.installed("two", 3, "b.go", lines("B", "b"))
	// The new release has the second change already.
	b.at.mu.Lock()
	b.at.newer = map[string]string{"a.go": lines("a", "a2"), "b.go": lines("B", "b")}
	b.at.status.Newer = &protocol.Newer{ID: "release-2"}
	b.at.mu.Unlock()
	update, err := b.Update(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	update = b.becomes(update.ID, Ready)
	if update.Title != "Update to Kami 2" || update.Release != "two" || len(update.Includes) != 1 || !strings.Contains(update.Said, "already has “two”") || b.at.on != "release-2" {
		t.Fatalf("%+v on %s", update, b.at.on)
	}
	if files := b.at.built[update.Version]; files["a.go"] != lines("A", "a2") || files["b.go"] != lines("B", "b") {
		t.Fatalf("%q", files)
	}
	b.answer(update, true)
	b.becomes(update.ID, Installed)
	status, _ := b.at.Status(t.Context())
	if slices.Contains(b.On(status), two.ID) {
		t.Fatal("a change that the release has counts as one of the owner's")
	}
	// Once the owner keeps the update, the change says that Kami has it, and not that it is off.
	if now, _ := b.Get(two.ID); now.State != Installed {
		t.Fatalf("it is %q before the update is kept", now.State)
	}
	b.at.mu.Lock()
	b.at.status.Kept = update.Version
	b.at.mu.Unlock()
	if now := b.becomes(two.ID, Settled); now.Reason == "" {
		t.Fatal("it does not say why")
	}
	if now, _ := b.Get(update.Includes[0]); now.State != Installed {
		t.Fatalf("a change that is on is %q", now.State)
	}
}

func TestAReleaseIsInstalledWithoutAnyChanges(t *testing.T) {
	b := newBench(t, map[string]string{"a.go": "a"})
	b.at.status.Newer = &protocol.Newer{ID: "release-2"}
	update, err := b.Update(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	update = b.becomes(update.ID, Ready)
	if update.Version != "release-2" || update.Title != "Update to Kami 2" || !update.Shared || len(b.at.built) != 0 {
		t.Fatalf("%+v", update)
	}
	b.answer(update, true)
	b.becomes(update.ID, Installed)
	if b.at.status.Running != "release-2" {
		t.Fatal(b.at.status.Running)
	}
}

func TestAReleaseThatDoesNotWorkHereIsNotOffered(t *testing.T) {
	b := newBench(t, map[string]string{"a.go": "a"})
	b.at.broken, b.at.status.Newer = true, &protocol.Newer{ID: "release-2"}
	update, err := b.Update(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if update = b.becomes(update.ID, Failed); update.Reason != "it does not work here" || update.Approval != "" {
		t.Fatalf("%+v", update)
	}
}

func TestPartsThatProtectTheOwnerAreNamed(t *testing.T) {
	if got := Sensitive([]string{"internal/approvals/store.go", "internal/executor/access.go", "frontend/src/App.tsx"}); !slices.Equal(got, []string{Approvals, Sandbox}) {
		t.Fatalf("%q", got)
	}
	for _, one := range guarded {
		for _, path := range one.paths {
			if path == "compose" {
				path = "compose.yaml"
			}
			if _, err := os.Stat(filepath.Join("..", "..", path)); err != nil {
				t.Errorf("%s names what is not there: %s", one.part, path)
			}
		}
	}
}

func TestAChangeSaysWhereItShows(t *testing.T) {
	web, phone := "frontend/src/topics/TopicsList.tsx", "mobile/src/topics/ChatRow.tsx"
	lines := "The times are there.\n\nWEB: The list of chats, on the right.\n**PHONE:** The list of chats, below the name."
	both := []Show{{OnWeb, "The list of chats, on the right."}, {OnPhone, "The list of chats, below the name."}}
	for name, test := range map[string]struct {
		said  string
		files []string
		want  []Show
	}{
		"both":                      {lines, []string{web, phone}, both},
		"shared code":               {lines, []string{"frontend/src/topics/rowTime.ts"}, both},
		"promised, but not made":    {lines, []string{web, "mobile/tests/topics.test.ts"}, both[:1]},
		"nothing on the phone":      {"Done.\nWEB: The list.\nPHONE: -", []string{web, phone}, []Show{{OnWeb, "The list."}}},
		"an agent that forgot them": {"Done.", []string{phone, "internal/host/server.go"}, []Show{{App: OnPhone}}},
		"only the server":           {"Done.\nWEB: -\nPHONE: -", []string{"internal/host/server.go"}, []Show{}},
	} {
		said, shows := split(test.said, test.files)
		if !reflect.DeepEqual(shows, test.want) || strings.Contains(said, "WEB") || strings.Contains(said, "PHONE") || said == "" {
			t.Errorf("%s: %q %v", name, said, shows)
		}
	}
	card := installDetail(Change{Said: "Done.", Shows: both[:1], Files: []string{web, "mobile/modules/app-icon/android/build.gradle"}})
	for _, want := range []string{"on the right", "In the phone app: nothing looks different", "needs a new build of the phone app"} {
		if !strings.Contains(card, want) {
			t.Errorf("%q does not say %q", card, want)
		}
	}
	if card := installDetail(Change{Said: "Done.", Shows: []Show{}}); !strings.Contains(card, "Nothing looks different") {
		t.Error(card)
	}
	promised := Change{Apps: []string{OnWeb, OnPhone}, Shows: both[:1]}
	if missing := promised.Missing(); !slices.Equal(missing, []string{OnPhone}) || !strings.Contains(correctPrompt(promised), "promised this change in the phone app") {
		t.Error(missing, correctPrompt(promised))
	}
}
