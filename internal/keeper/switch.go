package keeper

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"
)

// place is what a switch works on. Docker is the real one.
type place interface {
	// recipes describes the containers that run now and that a change from one version to
	// the other concerns: the account's Host, and the Controller if its image differs.
	recipes(ctx context.Context, account string, from, to Version) ([]Recipe, error)
	// room fails if there is not enough space for a copy of the data. It changes nothing.
	room(ctx context.Context, account string) error
	// reachable fails if a folder of the computer that the containers use cannot be read now.
	// It is asked while Kami still runs, because nothing starts again without that folder.
	reachable(ctx context.Context, recipes []Recipe) error
	// hold keeps the Controller from starting the account's Host until release.
	hold(account string) error
	release(account string) error
	stop(ctx context.Context, recipes []Recipe) error
	// save copies the data and returns the name of the copy. Nothing runs meanwhile.
	save(ctx context.Context, account string, recipes []Recipe) (string, error)
	// load puts a copy in the place of the data and returns the containers to create after
	// it. The Host is not among them if the records of the accounts are older now.
	load(ctx context.Context, account, name string, recipes []Recipe) ([]Recipe, error)
	// tidy removes copies that are neither named nor among the newest.
	tidy(account string, named []string) error
	// start names the version's images as those to use and creates the containers.
	start(ctx context.Context, account string, version Version, recipes []Recipe) error
	// ready waits until everything answers, or returns why it does not.
	ready(ctx context.Context, account string, recipes []Recipe) error
	// looks opens the pages of a new version. A version that comes back is not asked: that
	// it cannot be looked at is no reason to replace the data.
	looks(ctx context.Context, recipes []Recipe) error
}

const (
	keepTime  = 10 * time.Minute // for the owner to press Keep
	readyTime = 3 * time.Minute
	copyTime  = 60 * time.Minute
)

var (
	errBusy    = errors.New("another version is being put in place, or waits for Keep")
	errUnknown = errors.New("there is no such version")
)

// Keeper puts versions in place. It does one switch at a time, for all accounts, because
// they share the Controller and the disk.
type Keeper struct {
	store *Store
	place place
	now   func() time.Time
	turn  sync.Mutex
}

// Install puts a version in place and waits for it to answer. If it does not, the version
// before is back when Install returns, and the error says why. The version then has to be
// kept within keepTime.
func (k *Keeper) Install(ctx context.Context, account, id string) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	var from, to Version
	state := k.store.Read()
	for name, other := range state.Accounts {
		// The Controller is shared, so nobody may switch while another account waits.
		if other.Step != nil || other.Waiting != nil {
			return fmt.Errorf("%w (%s)", errBusy, name)
		}
	}
	a := state.Accounts[account]
	if a == nil {
		return errUnknown
	}
	var known bool
	if from, known = a.version(a.Running); !known {
		return fmt.Errorf("the version that runs: %w", errUnknown)
	}
	if to, known = a.version(id); !known {
		return errUnknown
	}
	from, to = state.resolve(from), state.resolve(to)
	recipes, err := k.place.recipes(ctx, account, from, to)
	if err != nil {
		return err
	}
	if err := errors.Join(k.place.tidy(account, a.copies()), k.place.room(ctx, account), k.place.reachable(ctx, recipes)); err != nil {
		return err
	}
	step := &Step{From: from.ID, To: to.ID, Phase: phaseStopping, Started: k.now(), Recipes: recipes}
	setSafe(step.Recipes, false)
	if err := k.step(account, step); err != nil {
		return err
	}
	if err := k.forward(ctx, account, to, step); err != nil {
		slog.Error("install a version", "account", account, "version", to.ID, "phase", step.Phase, "error", err)
		return errors.Join(err, k.undo(context.WithoutCancel(ctx), account, err.Error()))
	}
	return nil
}

func (k *Keeper) step(account string, step *Step) error {
	return k.store.ChangeAccount(account, func(_ *State, a *Account) error { a.Step = step; return nil })
}

func (k *Keeper) forward(ctx context.Context, account string, to Version, step *Step) error {
	if err := k.place.hold(account); err != nil {
		return err
	}
	if err := k.place.stop(ctx, step.Recipes); err != nil {
		return fmt.Errorf("end the version that runs: %w", err)
	}
	step.Phase = phaseCopying
	if err := k.step(account, step); err != nil {
		return err
	}
	name, err := k.save(ctx, account, step.Recipes)
	if err != nil {
		return err
	}
	step.Copy, step.Phase = name, phaseStarting
	if err := k.step(account, step); err != nil {
		return err
	}
	if err := k.start(ctx, account, to, step.Recipes); err != nil {
		return err
	}
	if err := k.place.looks(ctx, step.Recipes); err != nil {
		return err
	}
	if err := k.store.ChangeAccount(account, func(_ *State, a *Account) error {
		a.Running, a.Step = to.ID, nil
		for index := range a.Versions {
			if a.Versions[index].ID == to.ID {
				a.Versions[index].Copy, a.Versions[index].Before = name, step.From
			}
		}
		a.Waiting = &Waiting{Before: step.From, Until: k.now().Add(keepTime), Copy: name}
		a.tell("installed", to.ID, "", k.now())
		return nil
	}); err != nil {
		return err
	}
	return k.place.release(account)
}

func (k *Keeper) save(ctx context.Context, account string, recipes []Recipe) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, copyTime)
	defer cancel()
	name, err := k.place.save(ctx, account, recipes)
	if err != nil {
		return "", fmt.Errorf("copy the data: %w", err)
	}
	return name, nil
}

func (k *Keeper) start(ctx context.Context, account string, version Version, recipes []Recipe) error {
	ctx, cancel := context.WithTimeout(ctx, readyTime)
	defer cancel()
	if err := k.place.start(ctx, account, version, recipes); err != nil {
		return fmt.Errorf("start the version: %w", err)
	}
	if err := k.place.ready(ctx, account, recipes); err != nil {
		return fmt.Errorf("the version does not answer: %w", err)
	}
	return nil
}

// undo ends a step with the version from before it. Everything it needs is in the saved
// step, so it can be repeated from the start after any interruption. The caller holds turn.
func (k *Keeper) undo(ctx context.Context, account, reason string) error {
	state := k.store.Read()
	a := state.Accounts[account]
	if a == nil || a.Step == nil {
		return nil
	}
	step := a.Step
	before, known := a.version(step.From)
	if !known {
		before = Version{ID: Factory}
	}
	before = state.resolve(before)
	step.Reason = reason
	setSafe(step.Recipes, step.Safe)
	// An interrupted restore has to be ended, because the data is not whole until then.
	if step.Phase != phaseRestoring {
		step.Phase = phaseReturning
		if err := k.step(account, step); err != nil {
			return err
		}
	}
	if err := errors.Join(k.place.hold(account), k.place.stop(ctx, step.Recipes)); err != nil {
		return err
	}
	var failed error
	if step.Phase == phaseReturning {
		failed = k.start(ctx, account, before, step.Recipes)
	}
	if failed != nil && step.Copy == "" {
		return fmt.Errorf("the version before does not start either: %w", failed)
	}
	if failed != nil || step.Phase == phaseRestoring {
		// The newer version may have changed the data so that the older one cannot read it.
		if err := k.place.stop(ctx, step.Recipes); err != nil {
			return err
		}
		if step.Phase != phaseRestoring {
			newer, err := k.save(ctx, account, step.Recipes)
			if err != nil {
				return errors.Join(failed, err) // Never at the cost of what was written since.
			}
			step.Newer, step.Phase = newer, phaseRestoring
			if err := k.step(account, step); err != nil {
				return err
			}
		}
		recipes, err := k.place.load(ctx, account, step.Copy, step.Recipes)
		if err != nil {
			return fmt.Errorf("put the older data back: %w", err)
		}
		if err := k.start(ctx, account, before, recipes); err != nil {
			if step.Restore && step.Copy != step.Newer {
				// The owner chose this older data and it does not work. Theirs comes back.
				step.Copy, step.Reason = step.Newer, "the older data does not work with this version"
				if saved := k.step(account, step); saved != nil {
					return errors.Join(err, saved)
				}
				return errors.Join(err, k.undo(ctx, account, step.Reason))
			}
			return err
		}
	}
	if err := k.store.ChangeAccount(account, func(_ *State, a *Account) error {
		a.Running, a.Step, a.Waiting = before.ID, nil, nil
		if step.Newer != "" && step.Newer != step.Copy {
			a.Newer = step.Newer
		}
		if step.Restore {
			kind := "replaced"
			if step.Newer == "" || step.Newer == step.Copy {
				kind = "not-replaced"
			}
			a.tell(kind, step.To, reason, k.now())
			return nil
		}
		if a.Kept == step.To { // It worked once, and does not any more.
			a.Kept, a.Earlier = before.ID, ""
		}
		kind := "returned"
		if step.Newer != "" {
			kind = "restored"
		}
		a.tell(kind, step.To, reason, k.now())
		return nil
	}); err != nil {
		return err
	}
	return k.place.release(account)
}

// Restore puts an older copy in the place of the data. The version stays. What was there
// until now is copied first, and comes back if the older data does not work.
func (k *Keeper) Restore(ctx context.Context, account, name string) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	a := k.store.Read().Accounts[account]
	if a == nil {
		return errUnknown
	}
	if a.Waiting != nil {
		return errBusy
	}
	step, err := k.next(ctx, account, a.Running)
	if err != nil {
		return err
	}
	if err := errors.Join(k.place.tidy(account, append(a.copies(), name)), k.place.room(ctx, account), k.place.reachable(ctx, step.Recipes)); err != nil {
		return err
	}
	step.Restore, step.Reason = true, "you chose to restore older data"
	if step.Phase != phaseRestoring {
		step.Phase, step.Copy = phaseStopping, ""
	}
	if err := k.step(account, step); err != nil {
		return err
	}
	err = errors.Join(k.place.hold(account), k.place.stop(ctx, step.Recipes))
	if err == nil && step.Newer == "" { // Otherwise the data here is not whole.
		step.Newer, err = k.save(ctx, account, step.Recipes)
	}
	if err != nil {
		return errors.Join(err, k.undo(context.WithoutCancel(ctx), account, "the data of now could not be copied"))
	}
	step.Copy, step.Phase = name, phaseRestoring
	if err := k.step(account, step); err != nil {
		return err
	}
	return k.undo(context.WithoutCancel(ctx), account, step.Reason)
}

// Keep makes the installed version the one to return to.
func (k *Keeper) Keep(account, id string) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	return k.store.ChangeAccount(account, func(state *State, a *Account) error {
		if a.Waiting == nil || a.Running != id {
			return errUnknown
		}
		a.Waiting = nil
		if a.Kept != id {
			a.Earlier, a.Kept = a.Kept, id
		}
		a.tell("kept", id, "", k.now())
		adopt(state, a)
		return nil
	})
}

// Back returns to the version before the one that waits for Keep.
func (k *Keeper) Back(ctx context.Context, account, reason string) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	return k.back(ctx, account, reason)
}

func (k *Keeper) back(ctx context.Context, account, reason string) error {
	state := k.store.Read()
	a := state.Accounts[account]
	if a == nil || a.Waiting == nil {
		return errUnknown
	}
	from, known := a.version(a.Waiting.Before)
	to, _ := a.version(a.Running)
	if !known {
		from = Version{ID: Factory}
	}
	recipes, err := k.place.recipes(ctx, account, state.resolve(to), state.resolve(from))
	if err != nil {
		return err
	}
	// The step is written as an installation that did not work, which undo ends.
	if err := k.step(account, &Step{From: from.ID, To: to.ID, Phase: phaseReturning, Started: k.now(), Recipes: recipes, Copy: a.Waiting.Copy, Reason: reason}); err != nil {
		return err
	}
	return k.undo(ctx, account, reason)
}

// Choose goes to a version that was there before, on the data of now if it can read that.
// Unlike Back, it does not need one that waits for Keep, and unlike Install, the version
// needs no Keep. It also ends a step that could not be ended.
func (k *Keeper) Choose(ctx context.Context, account, to, reason string, safe bool) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	step, err := k.next(ctx, account, to)
	if err != nil {
		return err
	}
	step.Reason, step.Safe = reason, safe
	if err := k.step(account, step); err != nil {
		return err
	}
	return k.undo(context.WithoutCancel(ctx), account, reason)
}

// next is a step that ends with the given version. One that is stuck is changed, because it
// knows the containers, which may be gone, and whether the data is whole.
func (k *Keeper) next(ctx context.Context, account, to string) (*Step, error) {
	state := k.store.Read()
	a := state.Accounts[account]
	if a == nil {
		return nil, errUnknown
	}
	target, known := a.version(to)
	if !known {
		return nil, errUnknown
	}
	if a.Step.stuck() {
		step := *a.Step
		step.From, step.Tries, step.Restore = to, 0, false
		if older := a.copyFor(step.To, to); older != "" {
			step.Copy = older
		}
		return &step, nil
	}
	if a.Step != nil {
		return nil, errBusy
	}
	from, _ := a.version(a.Running)
	recipes, err := k.place.recipes(ctx, account, state.resolve(from), state.resolve(target))
	if err != nil {
		return nil, err
	}
	return &Step{From: target.ID, To: from.ID, Phase: phaseReturning, Started: k.now(), Recipes: recipes, Copy: a.copyFor(from.ID, target.ID), Safe: isSafe(recipes)}, nil
}

// safeStart is the variable that tells a Host to leave out what the owner added.
const safeStart = "KAMI_SAFE_START=1"

func isSafe(recipes []Recipe) bool {
	return slices.ContainsFunc(recipes, func(r Recipe) bool {
		return r.Role == roleHost && slices.ContainsFunc(list(r.Create["Env"]), func(entry any) bool { return entry == safeStart })
	})
}

func setSafe(recipes []Recipe, on bool) {
	for _, recipe := range recipes {
		if recipe.Role != roleHost || recipe.Create == nil {
			continue
		}
		variables := slices.DeleteFunc(slices.Clone(list(recipe.Create["Env"])), func(entry any) bool { return entry == safeStart })
		if on {
			variables = append(variables, safeStart)
		}
		recipe.Create["Env"] = variables
	}
}

// Check does what is due: it ends steps that a crash interrupted, and returns from versions
// that nobody kept. It is called when the service starts, and every few seconds.
func (k *Keeper) Check(ctx context.Context) error {
	k.turn.Lock()
	defer k.turn.Unlock()
	state, problems := k.store.Read(), []error(nil)
	names := make([]string, 0, len(state.Accounts))
	for name := range state.Accounts {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		a := state.Accounts[name]
		switch {
		case a.Step.stuck(): // The owner can choose what to try.
		case a.Step != nil:
			if err := k.undo(ctx, name, orElse(a.Step.Reason, "the computer or the recovery service stopped in the middle")); err != nil {
				problems = append(problems, err, k.failed(name, err))
			}
		case a.Waiting != nil && !k.now().Before(a.Waiting.Until):
			problems = append(problems, k.back(ctx, name, "nobody pressed Keep"))
		default: // It can have stopped after the last step was saved.
			problems = append(problems, k.place.release(name))
		}
	}
	return errors.Join(problems...)
}

// failed counts what happened to a step that Check could not end.
func (k *Keeper) failed(account string, cause error) error {
	return k.store.ChangeAccount(account, func(_ *State, a *Account) error {
		if a.Step == nil {
			return nil // It was ended, and the error is about something else.
		}
		if a.Step.Tries++; a.Step.stuck() {
			a.tell("failed", a.Step.From, cause.Error(), k.now())
		}
		return nil
	})
}

func orElse(text, other string) string {
	if text == "" {
		return other
	}
	return text
}

// resolve fills in the images that a version does not bring itself.
func (s State) resolve(v Version) Version {
	if v.Host == "" {
		v.Host = s.Release.Host
	}
	if v.Controller == "" {
		v.Controller = s.Release.Controller
	}
	return v
}
