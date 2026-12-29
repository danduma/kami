package selfchange

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/internal/approvals"
	"kami/internal/keeper/protocol"
)

// The kinds of cards. Only the owner's own button answers them.
const (
	WriteKind   = "kami.write"
	InstallKind = "kami.install"
)

var (
	ErrUnknown = errors.New("there is no such change")
	// ErrOver says that a change is past the point where this could be done.
	ErrOver = errors.New("this change is not at a point where that is possible")
)

// recovery is the recovery service.
type recovery interface {
	Status(context.Context) (protocol.Status, error)
	Source(ctx context.Context, release string) (io.ReadCloser, error)
	Update(ctx context.Context, release string) error
	Build(ctx context.Context, version, title string, anyway bool, on, archive string) error
	StopBuild(context.Context) error
	Install(ctx context.Context, version string) error
}

// Work is what an agent gets to do.
type Work struct {
	Change, Folder, Title, Prompt string
	// ReadOnly is for the second agent, which should not be of the same kind as the one of
	// the task Other.
	ReadOnly bool
	Other    string
}

type Options struct {
	Folder    string // of Kami's private data
	Recovery  recovery
	Tools     interface{ Ensure(context.Context) error }
	Approvals *approvals.Service
	// Chat is the lasting chat in which Kami is changed. It is made if it is missing.
	Chat func(context.Context) (string, error)
	// Start gives work to a coding agent and returns its task. Its end comes back with
	// TaskEnded.
	Start func(context.Context, Work) (task string, err error)
	Send  func(ctx context.Context, task, text string) error
	Stop  func(ctx context.Context, task string) error
	// Changed is called after every step.
	Changed func(Change)
}

// Service makes changes to Kami itself, one step after another. Every step is saved, so
// a new start of the Host goes on where the last one was.
type Service struct {
	Options
	source *Source
	store  *store
	wake   chan struct{}
	said   map[string]string // the last problem of a change, to say it once
}

// Open must come before the approvals are started.
func Open(options Options) (*Service, error) {
	records, err := openStore(filepath.Join(options.Folder, "changes.json"), time.Now)
	if err != nil {
		return nil, fmt.Errorf("read the changes to Kami: %w", err)
	}
	s := &Service{Options: options, source: NewSource(options.Folder), store: records, wake: make(chan struct{}, 1), said: map[string]string{}}
	options.Approvals.RegisterButtonOnly(WriteKind, s.allowed)
	options.Approvals.RegisterButtonOnly(InstallKind, s.install)
	options.Approvals.Resumes(InstallKind) // The Host that is told to install something ends with it.
	return s, nil
}

func cardOf(id string) string { return "change:" + id }

// ChangeOf names the change that a card is about, or nothing.
func ChangeOf(r approvals.Request) string {
	if r.Kind != WriteKind && r.Kind != InstallKind {
		return ""
	}
	id, _ := strings.CutPrefix(r.Task, "change:")
	return id
}

func (s *Service) List() []Change                { return s.store.all() }
func (s *Service) Get(id string) (Change, error) { return s.store.get(id) }
func (s *Service) poke() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}
func (s *Service) edit(id string, edit func(*Change) error) (Change, error) {
	change, err := s.store.edit(id, edit)
	if err == nil {
		s.told(change)
		s.poke()
	}
	return change, err
}

func (s *Service) told(change Change) {
	if s.Changed != nil {
		s.Changed(change)
	}
}

// Ask records a wish of the owner. Kami looks into it in the lasting chat.
func (s *Service) Ask(request, asked, from string) (Change, error) {
	if strings.TrimSpace(request) == "" {
		return Change{}, errors.New("say what should be different")
	}
	change, err := s.store.add(Change{Request: request, Asked: asked, From: from, State: Looking})
	if err == nil {
		s.told(change)
	}
	return change, err
}

// Propose shows the owner what would be different, for a wish or on Kami's own account. The
// apps are those in which they will see it.
func (s *Service) Propose(ctx context.Context, id, title, request, plan string, apps ...string) (Change, error) {
	if strings.TrimSpace(title) == "" || strings.TrimSpace(plan) == "" {
		return Change{}, errors.New("a proposal needs a title and a plan")
	}
	if _, err := s.Recovery.Status(ctx); err != nil {
		return Change{}, err
	}
	chat, err := s.Chat(ctx)
	if err != nil {
		return Change{}, err
	}
	if id == "" {
		change, err := s.Ask(cmp.Or(strings.TrimSpace(request), plan), "", "")
		if err != nil {
			return change, err
		}
		id = change.ID
	}
	change, err := s.store.get(id)
	if err != nil {
		return change, err
	}
	if change.Sets != nil || !slices.Contains([]string{Looking, Waiting, Refused, Stopped, Settled, Failed, Returned}, change.State) {
		return change, ErrOver
	}
	if change.State == Waiting {
		if err := s.withdraw(id, "Another plan took its place."); err != nil {
			return change, err
		}
	}
	card, err := s.Approvals.Create(approvals.Draft{Kind: WriteKind, Origin: approvals.Origin{Chat: chat, Task: cardOf(id)}, Card: approvals.Card{Title: title, Detail: plan}})
	if err != nil {
		return change, err
	}
	return s.edit(id, func(c *Change) error {
		*c = Change{ID: c.ID, Request: c.Request, Asked: c.Asked, From: c.From, Created: c.Created, Built: c.Built, // Another try begins anew.
			Title: title, Plan: plan, Apps: apps, State: Waiting, Approval: card.ID}
		return nil
	})
}

func (s *Service) withdraw(id, why string) error {
	return s.Approvals.Withdraw(approvals.Origin{Task: cardOf(id)}, why)
}

// Settle ends a wish that needs no new version of Kami, or says of a change that was taken back
// that Kami has it by now in another way.
func (s *Service) Settle(id, how string) (Change, error) {
	if strings.TrimSpace(how) == "" {
		return Change{}, errors.New("say how it was settled")
	}
	return s.edit(id, func(c *Change) error {
		if c.State != Looking && c.State != Waiting && c.State != Returned {
			return ErrOver
		}
		c.State, c.Reason = Settled, how
		return s.withdraw(id, how)
	})
}

// Hide takes a change that is over out of the chat it was asked in.
func (s *Service) Hide(id string) (Change, error) {
	return s.edit(id, func(c *Change) error {
		if !c.Over() {
			return ErrOver
		}
		c.Seen = true
		return nil
	})
}

// recorded waits until the change knows its card, which is saved a moment after the card.
func (s *Service) recorded(ctx context.Context, r approvals.Request) {
	for range 50 {
		if change, err := s.store.get(ChangeOf(r)); err != nil || change.Approval == r.ID || ctx.Err() != nil {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// allowed is what the button on the first card does.
func (s *Service) allowed(ctx context.Context, r approvals.Request) (string, error) {
	s.recorded(ctx, r)
	_, err := s.edit(ChangeOf(r), func(c *Change) error {
		if c.State != Waiting || c.Approval != r.ID {
			return fmt.Errorf("%w: %w", approvals.ErrNotMade, ErrOver)
		}
		c.State = Making
		return nil
	})
	return "A coding agent makes it now. The outcome comes as a card.", err
}

// install is what the button on the second card does. This Host usually ends before it
// returns, and the next one calls it again.
func (s *Service) install(ctx context.Context, r approvals.Request) (string, error) {
	s.recorded(ctx, r)
	change, err := s.edit(ChangeOf(r), func(c *Change) error {
		if c.Approval != r.ID || c.State != Ready && c.State != Installing && c.State != Installed && c.State != Returned {
			return fmt.Errorf("%w: %w", approvals.ErrNotMade, ErrOver)
		}
		if c.State == Ready {
			c.State = Installing
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	asked := false
	for {
		status, err := s.Recovery.Status(ctx)
		if err == nil {
			done, problem := became(status, change.Version)
			switch {
			case done:
				s.poke()
				return "It is installed.", nil
			case problem != "":
				s.poke()
				return "", fmt.Errorf("%w: %s", approvals.ErrNotMade, problem)
			case !asked && status.Phase == "":
				if err := s.Recovery.Install(ctx, change.Version); err != nil {
					_, _ = s.edit(change.ID, func(c *Change) error { c.State = Ready; return nil })
					return "", fmt.Errorf("%w: %w", approvals.ErrNotMade, err)
				}
				asked = true
			case asked && status.Phase == "" && status.Running != change.Version:
				asked = s.again(ctx)
			}
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(pause):
		}
	}
}

// again leaves the recovery service a moment to begin.
func (s *Service) again(ctx context.Context) bool {
	select {
	case <-ctx.Done():
	case <-time.After(5 * pause):
	}
	return true
}

var (
	pause = 2 * time.Second
	tick  = 3 * time.Second
)

// became tells what the recovery service did with a version: it runs, or it is gone again.
func became(status protocol.Status, version string) (runs bool, problem string) {
	for _, event := range slices.Backward(status.Events) {
		if event.Version != version {
			continue
		}
		switch event.Kind {
		case "installed", "kept":
			return status.Running == version, ""
		case "returned", "restored", "failed":
			if status.Phase != "" {
				return false, ""
			}
			return false, cmp.Or(event.Reason, "Kami went back to the version before")
		}
	}
	return status.Running == version && status.Phase == "", ""
}

// Stop ends the work on a change, wherever it is.
func (s *Service) Stop(ctx context.Context, id string) (Change, error) {
	change, err := s.store.get(id)
	if err != nil {
		return change, err
	}
	if change.Over() || change.State == Installing {
		return change, ErrOver
	}
	stopped, err := s.edit(id, func(c *Change) error { c.State, c.Reason = Stopped, ""; return nil })
	if err != nil {
		return stopped, err
	}
	problems := []error{s.withdraw(id, "The change was stopped.")}
	if change.State == Making && change.Task != "" && change.Ended == nil {
		problems = append(problems, s.Options.Stop(ctx, change.Task))
	}
	if change.State == Checking {
		if change.Review != "" && !change.Reviewed {
			problems = append(problems, s.Options.Stop(ctx, change.Review))
		}
		if status, err := s.Recovery.Status(ctx); err == nil && status.Build != nil && status.Build.Version == change.Version {
			problems = append(problems, s.Recovery.StopBuild(ctx))
		}
	}
	return stopped, errors.Join(append(problems, s.source.Close(id))...)
}

// Set turns a change on or off. That makes a new version of the release and the changes that
// are on, which goes the same way as any other.
func (s *Service) Set(ctx context.Context, id string, on bool) (Change, error) {
	change, err := s.store.get(id)
	if err != nil {
		return change, err
	}
	status, err := s.Recovery.Status(ctx)
	if err != nil {
		return change, err
	}
	now := s.included(status)
	if change.Sets != nil || change.Tip == "" || slices.Contains(now, id) == on {
		return change, ErrOver
	}
	verb, wanted := "Turn on: ", append(slices.Clone(now), id)
	if !on {
		verb, wanted = "Turn off: ", slices.DeleteFunc(slices.Clone(now), func(other string) bool { return other == id })
	}
	return s.compose(verb+change.Title, Sets{Wanted: wanted})
}

// Update prepares the newest release that was found, with the changes that are on. Without a
// newer one it brings them to the release that the installation has now.
func (s *Service) Update(ctx context.Context) (Change, error) {
	status, err := s.Recovery.Status(ctx)
	if err != nil {
		return Change{}, err
	}
	sets := Sets{Wanted: s.included(status), Update: true}
	switch {
	case status.Newer != nil:
		sets.To = status.Newer.ID
		return s.compose("Update Kami", sets)
	case s.Behind(status):
		return s.compose("Bring your changes to the new version of Kami", sets)
	}
	return Change{}, errors.New("there is no newer version of Kami")
}

// on is the newer release that a version is built on, or nothing.
func (c Change) on() string {
	if c.Sets == nil {
		return ""
	}
	return c.Sets.To
}

// Behind tells whether the changes that run belong to an older release than the installed one.
func (s *Service) Behind(status protocol.Status) bool {
	version, known := s.version(status.Running)
	return known && version.Release != "" && status.Release != "" && version.Release != status.Release
}

func (s *Service) compose(title string, sets Sets) (Change, error) {
	for _, change := range s.store.all() {
		if change.Sets != nil && !change.Over() {
			return change, errors.New("another selection of your changes is being made; stop it first")
		}
	}
	change, err := s.store.add(Change{Title: title, State: Checking, Sets: &sets})
	if err == nil {
		s.told(change)
		s.poke()
	}
	return change, err
}

// version finds the record of an installed version.
func (s *Service) version(id string) (Change, bool) {
	for _, change := range s.store.all() {
		if change.Version == id && id != "" {
			return change, true
		}
	}
	return Change{}, false
}

// included lists the changes in the version that runs, in their order.
func (s *Service) included(status protocol.Status) []string {
	version, _ := s.version(status.Running)
	return version.Includes
}

// On tells which changes the running version has.
func (s *Service) On(status protocol.Status) []string { return s.included(status) }

// TaskEnded takes the outcome of an agent's work. It reports whether the task was one of a
// change to Kami.
func (s *Service) TaskEnded(task string, ended Ended) (bool, error) {
	for _, change := range s.store.all() {
		if task == "" || change.Task != task && change.Review != task {
			continue
		}
		_, err := s.edit(change.ID, func(c *Change) error {
			switch {
			case c.Task == task && c.State == Making:
				c.Ended = &ended
			case c.Review == task && c.State == Checking && !c.Reviewed:
				c.Reviewed = true
				c.Findings = strings.TrimSpace(ended.Answer)
				if ended.State != "completed" {
					c.Findings = "The second agent could not finish: " + cmp.Or(ended.Problem, ended.State)
				}
			}
			return nil
		})
		return true, err
	}
	return false, nil
}

// Run moves every change on until ctx ends.
func (s *Service) Run(ctx context.Context) {
	for {
		for _, change := range s.store.all() {
			if ctx.Err() != nil {
				return
			}
			if err := s.advance(ctx, change); err != nil && ctx.Err() == nil {
				if s.said[change.ID] != err.Error() { // It is tried again, and said once.
					s.said[change.ID] = err.Error()
					slog.Warn("a change to Kami does not go on", "change", change.ID, "state", change.State, "error", err)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-time.After(tick):
		}
	}
}

// advance does what is next for a change. After an error it is called again, so nothing may
// happen twice; what cannot work is saved as Failed.
func (s *Service) advance(ctx context.Context, change Change) error {
	switch change.State {
	case Waiting, Ready:
		return s.answered(change)
	case Making:
		if change.Task == "" {
			return s.begin(ctx, change)
		}
		if change.Ended != nil {
			return s.take(ctx, change)
		}
	case Checking:
		return s.check(ctx, change)
	case Installing, Installed:
		status, err := s.Recovery.Status(ctx)
		if err != nil {
			return err
		}
		return s.settled(change, status)
	}
	return nil
}

// answered looks whether the owner said no. The yes comes through the approval itself.
func (s *Service) answered(change Change) error {
	card, err := s.Approvals.Get(change.Approval)
	if err != nil && !errors.Is(err, approvals.ErrNotFound) {
		return err
	}
	if err == nil && card.State != approvals.Refused {
		return nil
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		if c.State == change.State && c.Approval == change.Approval {
			c.State, c.Reason = Refused, ""
		}
		return nil
	})
	return errors.Join(err, s.source.Close(change.ID))
}

func (s *Service) settled(change Change, status protocol.Status) error {
	if change.State == Installed && change.Sets != nil && change.Sets.Update && status.Kept == change.Version {
		if err := s.partOfKami(change); err != nil {
			return err
		}
	}
	runs, problem := became(status, change.Version)
	next := change.State
	switch {
	case runs:
		next = Installed
	case problem != "":
		next = Returned
	}
	if next == change.State {
		return nil
	}
	if err := s.source.Close(change.ID); err != nil {
		return err
	}
	_, err := s.edit(change.ID, func(c *Change) error { c.State, c.Reason = next, problem; return nil })
	if err != nil || next != Installed {
		return err
	}
	if change.Sets != nil { // From now on the changes are those that fit to this release.
		for id, span := range change.Sets.Fitted {
			if _, err := s.edit(id, func(c *Change) error { c.Base, c.Tip = span.Base, span.Tip; return nil }); err != nil && !errors.Is(err, ErrUnknown) {
				return err
			}
		}
	}
	return nil
}

// partOfKami marks the changes that an update left out because the new release has them itself.
// They look like changes that are off otherwise, and the owner would turn them on again.
func (s *Service) partOfKami(update Change) error {
	for _, id := range update.Sets.Wanted {
		if one, err := s.store.get(id); slices.Contains(update.Includes, id) || err != nil || one.State != Installed {
			continue
		}
		if _, err := s.edit(id, func(c *Change) error {
			c.State, c.Reason = Settled, "The new version of Kami has this itself."
			return nil
		}); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) fail(ctx context.Context, change Change, reason string) error {
	_, err := s.edit(change.ID, func(c *Change) error {
		if c.State != change.State { // The owner stopped it meanwhile.
			return nil
		}
		c.State, c.Reason = Failed, reason
		return nil
	})
	return errors.Join(err, s.source.Close(change.ID))
}

// release returns the commit of the installed release.
func (s *Service) release(ctx context.Context, status protocol.Status) (string, error) {
	if status.Release == "" {
		return "", errors.New("the recovery service is too old for this; update Kami first")
	}
	return s.released(ctx, status.Release, "")
}

// released returns the commit of a release with this name. The recovery service has its source
// under the ID of a version, or under none if it is the installed one.
func (s *Service) released(ctx context.Context, name, id string) (string, error) {
	commit, err := s.source.Released(ctx, name)
	if err != nil || commit != "" {
		return commit, err
	}
	archive, err := s.Recovery.Source(ctx, id)
	if err != nil {
		return "", err
	}
	defer archive.Close()
	return s.source.Release(ctx, name, archive)
}

// fetched waits until the recovery service has the release of an update. It returns nothing
// while that goes on, or when the change needs no more than that.
func (s *Service) fetched(ctx context.Context, change Change, status protocol.Status) (*protocol.Release, error) {
	to := change.Sets.To
	if index := slices.IndexFunc(status.Versions, func(v protocol.Release) bool { return v.ID == to }); index >= 0 {
		release := status.Versions[index]
		if len(change.Sets.Wanted) > 0 {
			return &release, nil
		}
		_, err := s.edit(change.ID, func(c *Change) error {
			c.Version, c.Release, c.Title = to, release.Release, updateTitle(release)
			return nil
		})
		return nil, err
	}
	if build := status.Build; build != nil && build.Version == to {
		if build.State == protocol.BuildFailed {
			return nil, s.fail(ctx, change, build.Error)
		}
		return nil, nil
	}
	if status.Newer != nil && status.Newer.ID != to { // An even newer one came out.
		_, err := s.edit(change.ID, func(c *Change) error { c.Sets.To = status.Newer.ID; return nil })
		return nil, err
	}
	if status.Newer == nil {
		return nil, s.fail(ctx, change, "The new version is no longer there. Look for it again.")
	}
	if err := s.Recovery.Update(ctx, to); err != nil && !errors.Is(err, ErrAnother) {
		return nil, s.fail(ctx, change, err.Error())
	}
	return nil, nil
}

func updateTitle(release protocol.Release) string {
	if release.Title == "" {
		return "Update Kami"
	}
	return "Update to " + release.Title
}

// current is the source that runs now, and the changes in it.
func (s *Service) current(ctx context.Context) (commit string, includes []string, release string, err error) {
	status, err := s.Recovery.Status(ctx)
	if err != nil {
		return "", nil, "", err
	}
	if version, known := s.version(status.Running); known && version.Commit != "" {
		return version.Commit, version.Includes, version.Release, nil
	}
	commit, err = s.release(ctx, status)
	return commit, nil, status.Release, err
}

// begin gives the change to an agent.
func (s *Service) begin(ctx context.Context, change Change) error {
	base, _, _, err := s.current(ctx)
	if err != nil {
		return err
	}
	prompt := writerPrompt(change)
	if change.Sets != nil { // It is one of the owner's changes that has to fit to a release.
		old, err := s.store.get(change.Sets.Fitting)
		if err != nil {
			return s.fail(ctx, change, err.Error())
		}
		diff, err := s.source.Diff(ctx, old.Base, old.Tip, 200_000)
		if err != nil {
			return err
		}
		base, prompt = change.Base, mergePrompt(old, diff)
	}
	if err := s.Tools.Ensure(ctx); err != nil {
		return err
	}
	folder, err := s.source.Open(ctx, change.ID, base)
	if err != nil {
		return err
	}
	task, err := s.Start(ctx, Work{Change: change.ID, Folder: folder, Title: change.Title, Prompt: prompt})
	if err != nil {
		return s.fail(ctx, change, "No coding agent could begin: "+err.Error())
	}
	saved, err := s.edit(change.ID, func(c *Change) error {
		if c.State == Making {
			c.Base, c.Task, c.Ended = base, task, nil
		}
		return nil
	})
	if err == nil && saved.State != Making { // It was stopped in the meantime.
		return s.Options.Stop(ctx, task)
	}
	return err
}

// take saves what the agent made.
func (s *Service) take(ctx context.Context, change Change) error {
	if change.Ended.State != "completed" {
		return s.fail(ctx, change, cmp.Or(change.Ended.Problem, "The coding agent did not finish."))
	}
	tip, files, err := s.source.Take(ctx, change.ID, change.Base, cmp.Or(change.Title, "Change"))
	if err != nil {
		return s.fail(ctx, change, err.Error())
	}
	if change.Sets != nil {
		_, err := s.edit(change.ID, func(c *Change) error {
			if c.State != Making {
				return nil
			}
			if c.Sets.Fitted == nil {
				c.Sets.Fitted = map[string]Span{}
			}
			c.Sets.Fitted[c.Sets.Fitting] = Span{c.Sets.Fitting, c.Base, tip} // Without a difference, the release has it already.
			c.Said, c.State, c.Task, c.Ended, c.Sets.Fitting = strings.TrimSpace(c.Said+"\n\n"+c.Ended.Answer), Checking, "", nil, ""
			return nil
		})
		return errors.Join(err, s.source.Close(change.ID))
	}
	if len(files) == 0 {
		return s.fail(ctx, change, cmp.Or(strings.TrimSpace(change.Ended.Answer), "The coding agent changed nothing."))
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		if c.State == Making {
			c.Tip, c.Files, c.State = tip, files, Checking
			c.Said, c.Shows = split(c.Ended.Answer, files)
			c.Version = ""
		}
		return nil
	})
	return err
}

// check has the version built and looked at, and then asks the owner, or the agent again.
func (s *Service) check(ctx context.Context, change Change) error {
	if change.Version == "" {
		return s.assemble(ctx, change)
	}
	if change.Review == "" && !change.Reviewed && change.Sets == nil {
		task, err := s.Start(ctx, Work{Change: change.ID, Folder: s.source.Work(change.ID), Title: "Review: " + change.Title, Prompt: reviewPrompt(change), ReadOnly: true, Other: change.Task})
		change, err = s.edit(change.ID, func(c *Change) error {
			if c.Review = task; err != nil {
				c.Reviewed, c.Findings = true, "Nobody could look at the change: "+err.Error()
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	if !change.Checked {
		return s.built(ctx, change)
	}
	if !change.Reviewed && change.Sets == nil {
		return nil
	}
	return s.decide(ctx, change)
}

// assemble puts the change on what runs now, or a selection of changes on the release.
func (s *Service) assemble(ctx context.Context, change Change) error {
	commit, includes, release, err := s.current(ctx)
	if err != nil {
		return err
	}
	spans := []Span{{change.ID, change.Base, change.Tip}}
	if change.Sets == nil {
		includes = append(slices.Clone(includes), change.ID)
	} else {
		status, err := s.Recovery.Status(ctx)
		if err != nil {
			return err
		}
		if change.Sets.To != "" {
			newer, err := s.fetched(ctx, change, status)
			if err != nil || newer == nil {
				return err
			}
			release, change.Title = newer.Release, updateTitle(*newer)
			if commit, err = s.released(ctx, release, newer.ID); err != nil {
				return err
			}
		} else {
			if commit, err = s.release(ctx, status); err != nil {
				return err
			}
			release = status.Release
		}
		includes, spans = change.Sets.Wanted, nil
		for _, id := range includes {
			span, fitted := change.Sets.Fitted[id]
			if !fitted {
				one, err := s.store.get(id)
				if err != nil {
					return s.fail(ctx, change, "One of the changes is no longer there.")
				}
				span = Span{id, one.Base, one.Tip}
			}
			spans = append(spans, span)
		}
	}
	whole, already, err := s.source.Compose(ctx, commit, spans)
	var conflict Conflict
	if errors.As(err, &conflict) {
		if change.Sets == nil {
			return s.fail(ctx, change, "Another change to the same places was installed meanwhile. Ask for this one again.")
		}
		return s.fit(ctx, change, commit, spans, conflict)
	}
	if err != nil {
		return err
	}
	if change.Sets != nil && len(already) > 0 {
		includes = slices.DeleteFunc(slices.Clone(includes), func(id string) bool { return slices.Contains(already, id) })
		for _, id := range already {
			if one, err := s.store.get(id); err == nil {
				change.Said = strings.TrimSpace(change.Said + "\n\nThe new version already has “" + one.Title + "”.")
			}
		}
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		c.Built++
		c.Said = change.Said
		c.Version, c.Commit, c.Includes, c.Release, c.Title = fmt.Sprintf("%s-%d", c.ID, c.Built), whole, includes, release, change.Title
		c.Checked, c.Anyway, c.Trouble, c.Failures, c.OneWay, c.Shared, c.Review, c.Reviewed, c.Findings = false, false, "", nil, false, false, "", false, ""
		return nil
	})
	return err
}

// fit has an agent bring a change to a release that it does not fit to.
func (s *Service) fit(ctx context.Context, change Change, release string, spans []Span, conflict Conflict) error {
	index := slices.IndexFunc(spans, func(span Span) bool { return span.ID == conflict.ID })
	one, err := s.store.get(conflict.ID)
	if err != nil {
		return err
	}
	if _, tried := change.Sets.Fitted[conflict.ID]; tried || !change.Sets.Update {
		return s.fail(ctx, change, fmt.Sprintf("“%s” does not work without a change that would be off.", one.Title))
	}
	below, _, err := s.source.Compose(ctx, release, spans[:index])
	if err != nil {
		return err
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		c.State, c.Base, c.Task, c.Ended, c.Sets.Fitting = Making, below, "", nil, conflict.ID
		return nil
	})
	return err
}

// built asks the recovery service how far it is, and sends the version if it has none.
func (s *Service) built(ctx context.Context, change Change) error {
	status, err := s.Recovery.Status(ctx)
	if err != nil {
		return err
	}
	build := status.Build
	there := slices.ContainsFunc(status.Versions, func(v protocol.Release) bool { return v.ID == change.Version })
	if !there && (build == nil || build.Version != change.Version || build.State == protocol.BuildFound && change.Anyway) {
		archive := filepath.Join(s.Folder, change.Version+".tar")
		defer os.Remove(archive)
		if err := errors.Join(s.source.Keep(ctx, change.Version, change.Commit), s.source.Archive(ctx, change.Commit, archive)); err != nil {
			return err
		}
		if err := s.Recovery.Build(ctx, change.Version, cmp.Or(change.Title, "A change"), change.Anyway, change.on(), archive); err != nil && !errors.Is(err, ErrAnother) {
			return err
		}
		return nil
	}
	if build == nil || build.Version != change.Version { // The service was started again after it was done.
		build = &protocol.Build{State: protocol.BuildReady, Controller: change.on() != ""}
	}
	switch build.State {
	case protocol.BuildReady, protocol.BuildFound, protocol.BuildFailed:
	default:
		return nil
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		c.Checked, c.Trouble, c.OneWay, c.Shared = true, build.Error, build.OneWay, build.Controller
		if len(build.Failures) > 0 {
			c.Failures = build.Failures
		}
		return nil
	})
	return err
}

// decide sends a change back once with what was found, and otherwise asks the owner.
func (s *Service) decide(ctx context.Context, change Change) error {
	clean := strings.Contains(strings.ToUpper(change.Findings), NoFindings) || change.Sets != nil
	if change.Round == 0 && change.Sets == nil && (change.Trouble != "" || len(change.Failures) > 0 || !clean || len(change.Missing()) > 0) {
		if err := s.Send(ctx, change.Task, correctPrompt(change)); err == nil {
			_, err := s.edit(change.ID, func(c *Change) error {
				if c.State == Checking {
					c.State, c.Round, c.Ended = Making, c.Round+1, nil
				}
				return nil
			})
			return err
		} else {
			slog.Warn("send a change to Kami back to its agent", "change", change.ID, "error", err)
		}
	}
	if change.Trouble != "" {
		return s.fail(ctx, change, change.Trouble)
	}
	if len(change.Failures) > 0 && !change.Anyway { // The owner sees what fails and decides.
		_, err := s.edit(change.ID, func(c *Change) error { c.Anyway, c.Checked = true, false; return nil })
		return err
	}
	chat, err := s.Chat(ctx)
	if err != nil {
		return err
	}
	if err := s.withdraw(change.ID, "A newer card took its place."); err != nil { // from before a crash
		return err
	}
	card, err := s.Approvals.Create(approvals.Draft{Kind: InstallKind, Origin: approvals.Origin{Chat: chat, Task: cardOf(change.ID)},
		Card: approvals.Card{Title: cmp.Or(change.Title, "Install the change"), Detail: installDetail(change)}})
	if err != nil {
		return err
	}
	_, err = s.edit(change.ID, func(c *Change) error {
		if c.State == Checking {
			c.State, c.Approval = Ready, card.ID
		}
		return nil
	})
	return err
}

// installDetail is the card in words. The apps show the same from the record of the change.
func installDetail(c Change) string {
	var text strings.Builder
	text.WriteString(cmp.Or(c.Said, c.Plan, "Kami starts again with this selection of your changes."))
	if c.Sets == nil {
		text.WriteString("\n\n" + c.WhereItShows())
	}
	if c.OneWay {
		text.WriteString("\n\nThis changes how data is saved. Going back would lose what came after.")
	}
	if c.Shared {
		text.WriteString("\n\nIt changes the part of Kami that all accounts use.")
	}
	if parts := Sensitive(c.Files); len(parts) > 0 {
		text.WriteString("\n\nIt touches parts that protect you: " + strings.Join(parts, ", ") + ".")
	}
	for _, failure := range c.Failures {
		text.WriteString("\n\nThis check fails: " + failure.Check + ": " + strings.Join(failure.Tests, ", "))
	}
	if c.Findings != "" && !strings.Contains(strings.ToUpper(c.Findings), NoFindings) {
		text.WriteString("\n\nA second agent says:\n" + c.Findings)
	}
	return text.String()
}
