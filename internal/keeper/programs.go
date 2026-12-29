package keeper

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/internal/keeper/protocol"
)

// Programs beside Kami. The Host brings the recipe after its owner allowed it, but this service does
// not trust it: a recipe can only name images by their content, and gets a network and volumes of
// its own. No part of the computer, no Docker, nothing of Kami.

// kept is a program that an account has, as this service remembers it.
type kept struct {
	protocol.Program
	State   string    `json:"state"`
	Problem string    `json:"problem,omitempty"`
	Since   time.Time `json:"since"`
	Port    int       `json:"port,omitempty"` // 0 until it has run once
	// Off says that the owner stopped it.
	Off bool `json:"off,omitempty"`
}

// shelf keeps the programs of all accounts in one file.
type shelf struct {
	path string
	mu   sync.Mutex
	all  map[string]map[string]*kept // by account and ID
	busy map[string]bool
}

func openShelf(folder string) (*shelf, error) {
	s := &shelf{path: filepath.Join(folder, "programs.json"), all: map[string]map[string]*kept{}, busy: map[string]bool{}}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &s.all)
	}
	return s, err
}

func (s *shelf) get(account, id string) (kept, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if one := s.all[account][id]; one != nil {
		return *one, true
	}
	return kept{}, false
}

// change saves a program, or forgets it if edit returns false.
func (s *shelf) change(account, id string, edit func(*kept) bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	one := kept{}
	if old := s.all[account][id]; old != nil {
		one = *old
	}
	if s.all[account] == nil {
		s.all[account] = map[string]*kept{}
	}
	if edit(&one) {
		s.all[account][id] = &one
	} else {
		delete(s.all[account], id)
	}
	data, err := json.MarshalIndent(s.all, "", "  ")
	if err != nil {
		return err
	}
	return writeDurably(s.path, data)
}

// take lets one thing at a time happen to a program.
func (s *shelf) take(account, id string) (func(), error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := account + "/" + id
	if s.busy[key] {
		return nil, errors.New("something else is being done with this program; wait until it is over")
	}
	s.busy[key] = true
	return func() { s.mu.Lock(); delete(s.busy, key); s.mu.Unlock() }, nil
}

var (
	programName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
	exactImage  = regexp.MustCompile(`^[a-z0-9][a-z0-9._/:-]{0,200}@sha256:[0-9a-f]{64}$`)
	variable    = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,100}$`)
)

// proper refuses a recipe that asks for more than a program needs.
func proper(p protocol.Program) error {
	if !programName.MatchString(p.ID) || len(p.Parts) == 0 || len(p.Parts) > 12 {
		return errors.New("the program needs an ID of small letters, and up to 12 parts")
	}
	names, inside := map[string]bool{}, func(at string) bool {
		return path.IsAbs(at) && path.Clean(at) == at && at != "/" && !slices.ContainsFunc([]string{"/proc", "/sys", "/dev"}, func(no string) bool { return at == no || strings.HasPrefix(at, no+"/") })
	}
	for _, part := range p.Parts {
		if !programName.MatchString(part.Name) || names[part.Name] {
			return fmt.Errorf("%q is no name for a part", part.Name)
		}
		names[part.Name] = true
		if !exactImage.MatchString(part.Image) {
			return fmt.Errorf("%s: the image has to be named by its content, with @sha256:", part.Name)
		}
		if part.Memory < 16<<20 {
			return fmt.Errorf("%s: say how much memory it needs", part.Name)
		}
		for name, at := range part.Volumes {
			if !programName.MatchString(name) || !inside(at) {
				return fmt.Errorf("%s: %s cannot be kept at %s", part.Name, name, at)
			}
		}
		for at := range part.Files {
			if !inside(at) {
				return fmt.Errorf("%s: no file can be at %s", part.Name, at)
			}
		}
		for name := range part.Env {
			if !variable.MatchString(name) {
				return fmt.Errorf("%s: %q is no name of a variable", part.Name, name)
			}
		}
	}
	if !names[p.Door.Part] || p.Door.Port < 1 || p.Door.Port > 65535 || !strings.HasPrefix(p.Door.Path, "/") {
		return errors.New("the program does not say where it is opened")
	}
	return nil
}

// TooSmall says what the computer lacks for a program.
type TooSmall struct{ Disk, Memory uint64 }

func (e TooSmall) Error() string {
	var lacks []string
	if e.Disk > 0 {
		lacks = append(lacks, fmt.Sprintf("%.1f GB on Docker's disk", float64(e.Disk)/(1<<30)))
	}
	if e.Memory > 0 {
		lacks = append(lacks, fmt.Sprintf("%.1f GB of memory", float64(e.Memory)/(1<<30)))
	}
	return "this computer has too little room for it: " + strings.Join(lacks, " and ") + " are missing"
}

// Put installs a program, or brings one that is there to another version. It returns when that
// has begun. The owner can want it anyway although the computer looks too small.
func (s *Service) Put(account string, p protocol.Program, anyway bool) error {
	if err := proper(p); err != nil {
		return err
	}
	free, err := s.shelf.take(account, p.ID)
	if err != nil {
		return err
	}
	old, there := s.shelf.get(account, p.ID)
	there = there && old.Port != 0
	if !anyway {
		if err := s.at.fits(context.Background(), account, p); err != nil {
			free()
			return err
		}
	}
	if err := s.shelf.change(account, p.ID, func(k *kept) bool {
		if !there { // The recipe of an update takes its place once it has worked.
			*k = kept{Program: p, Since: s.now()}
		}
		k.State, k.Problem = protocol.ProgramFetching, ""
		return true
	}); err != nil {
		free()
		return err
	}
	go func() {
		defer free()
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Minute)
		defer cancel()
		var err error
		if there {
			err = s.bringTo(ctx, account, old, p)
		} else {
			err = s.bring(ctx, account, p)
		}
		if err != nil {
			slog.Error("install a program", "account", account, "program", p.ID, "error", err)
		}
	}()
	return nil
}

func (s *Service) state(account, id, state string) error {
	return s.shelf.change(account, id, func(k *kept) bool { k.State = state; return true })
}

// bring installs one that was not there. If it does not start, nothing of it stays but the reason.
func (s *Service) bring(ctx context.Context, account string, p protocol.Program) error {
	err := withRoom(ctx, s.at.folder, func(ctx context.Context) error { return s.at.fetchProgram(ctx, p) })
	port := 0
	if err == nil {
		if err = s.state(account, p.ID, protocol.ProgramStarting); err == nil {
			port, err = s.at.startProgram(ctx, account, p, 0)
		}
	}
	if err != nil {
		clean, done := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
		defer done()
		left := errors.Join(s.at.dropProgram(clean, account, p.ID), s.at.tidyProgram(clean, p, protocol.Program{}))
		return errors.Join(err, left, s.shelf.change(account, p.ID, func(k *kept) bool {
			k.State, k.Problem, k.Port = protocol.ProgramFailed, err.Error(), 0
			return true
		}))
	}
	return s.shelf.change(account, p.ID, func(k *kept) bool {
		k.State, k.Problem, k.Port, k.Since = protocol.ProgramRunning, "", port, s.now()
		return true
	})
}

// bringTo copies the data, starts the other version, and goes back if that does not answer.
func (s *Service) bringTo(ctx context.Context, account string, old kept, p protocol.Program) error {
	back := func(problem error) error {
		return errors.Join(problem, s.shelf.change(account, p.ID, func(k *kept) bool {
			k.State = protocol.ProgramRunning
			k.Problem = "The update did not work, so " + cmp.Or(old.Version, "the version before") + " runs again: " + problem.Error()
			return true
		}))
	}
	if err := withRoom(ctx, s.at.folder, func(ctx context.Context) error { return s.at.fetchProgram(ctx, p) }); err != nil {
		return back(err) // It never stopped.
	}
	copied := s.programCopy(account, p.ID)
	if err := os.Remove(copied); err != nil && !errors.Is(err, fs.ErrNotExist) { // Its data is older.
		return back(err)
	}
	if err := s.state(account, p.ID, protocol.ProgramUpdating); err != nil {
		return err
	}
	if err := s.at.saveProgram(ctx, account, old.Program, copied); err != nil {
		_, again := s.at.startProgram(ctx, account, old.Program, old.Port)
		return back(errors.Join(err, again))
	}
	port, err := s.at.startProgram(ctx, account, p, old.Port)
	if err != nil {
		again := s.returnTo(context.WithoutCancel(ctx), account, old.Program, old.Port)
		return back(errors.Join(err, again))
	}
	return errors.Join(s.shelf.change(account, p.ID, func(k *kept) bool {
		*k = kept{Program: p, State: protocol.ProgramRunning, Port: port, Since: s.now()}
		return true
	}), s.at.tidyProgram(ctx, old.Program, p))
}

func (s *Service) programCopy(account, id string) string {
	return filepath.Join(s.at.folder, "programs", account, id+".tar.gz")
}

// returnTo puts back the version and the data from before an update.
func (s *Service) returnTo(ctx context.Context, account string, old protocol.Program, port int) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	file, err := os.Open(s.programCopy(account, old.ID))
	if errors.Is(err, fs.ErrNotExist) { // It ended before there was one, so the data is as it was.
		_, err = s.at.startProgram(ctx, account, old, port)
		return err
	}
	if err != nil {
		return err
	}
	defer file.Close()
	return s.at.loadProgram(ctx, account, old, port, file)
}

// Load puts a copy that Copy made in the place of a program's data.
func (s *Service) Load(ctx context.Context, account, id string, from io.Reader) error {
	free, err := s.shelf.take(account, id)
	if err != nil {
		return err
	}
	defer free()
	k, there := s.shelf.get(account, id)
	if !there {
		return errNoProgram
	}
	if err := s.at.checkCopy(ctx, from, s.programCopy(account, id)+".new", k.Program); err != nil {
		return err
	}
	defer os.Remove(s.programCopy(account, id) + ".new")
	if err := os.Remove(s.programCopy(account, id)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := s.state(account, id, protocol.ProgramLoading); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Minute)
	defer cancel()
	before := s.programCopy(account, id)
	err = s.at.saveProgram(ctx, account, k.Program, before)
	if err == nil {
		file, open := os.Open(before + ".new")
		if err = open; err == nil {
			defer file.Close()
			err = s.at.loadProgram(ctx, account, k.Program, k.Port, file)
		}
		if err != nil {
			err = errors.Join(err, s.returnTo(ctx, account, k.Program, k.Port))
		}
	} else {
		_, again := s.at.startProgram(ctx, account, k.Program, k.Port)
		err = errors.Join(err, again)
	}
	return errors.Join(err, s.shelf.change(account, id, func(k *kept) bool { k.Off = false; return true }), s.settle(ctx, account, id))
}

var errNoProgram = errors.New("there is no such program")

// settle writes down whether a program runs now.
func (s *Service) settle(ctx context.Context, account, id string) error {
	return s.shelf.change(account, id, func(k *kept) bool {
		k.State = protocol.ProgramStopped
		if s.at.programRuns(ctx, account, k.Program) {
			k.State = protocol.ProgramRunning
		}
		return true
	})
}

// Copy writes the data of a program. It stands still meanwhile, so that all of it fits together.
func (s *Service) Copy(ctx context.Context, account, id string, to io.Writer) error {
	free, err := s.shelf.take(account, id)
	if err != nil {
		return err
	}
	defer free()
	k, there := s.shelf.get(account, id)
	if !there || k.State != protocol.ProgramRunning && k.State != protocol.ProgramStopped {
		return errNoProgram
	}
	at := s.programCopy(account, id) + ".asked"
	defer os.Remove(at)
	if err := s.state(account, id, protocol.ProgramCopying); err != nil {
		return err
	}
	work, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Minute)
	defer cancel()
	err = s.at.saveProgram(work, account, k.Program, at)
	if !k.Off {
		_, again := s.at.startProgram(work, account, k.Program, k.Port)
		err = errors.Join(err, again)
	}
	if err = errors.Join(err, s.settle(work, account, id)); err != nil {
		return err
	}
	file, err := os.Open(at)
	if err != nil {
		return err
	}
	defer file.Close()
	_, err = io.Copy(to, file)
	return err
}

// Turn starts or stops a program.
func (s *Service) Turn(ctx context.Context, account, id string, on bool) error {
	free, err := s.shelf.take(account, id)
	if err != nil {
		return err
	}
	defer free()
	k, there := s.shelf.get(account, id)
	if !there || k.Port == 0 {
		return errNoProgram
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Minute)
	defer cancel()
	if on {
		_, err = s.at.startProgram(ctx, account, k.Program, k.Port)
	} else {
		err = s.at.stopProgram(ctx, account, id)
	}
	if err == nil {
		err = s.shelf.change(account, id, func(k *kept) bool { k.Off, k.Problem = !on, ""; return true })
	}
	return errors.Join(err, s.settle(ctx, account, id))
}

// Remove takes a program away with its data. The Host makes a copy first if the owner wants one.
func (s *Service) Remove(ctx context.Context, account, id string) error {
	free, err := s.shelf.take(account, id)
	if err != nil {
		return err
	}
	defer free()
	k, there := s.shelf.get(account, id)
	if !there {
		return nil
	}
	if a := s.store.Read().Accounts[account]; a != nil && a.Step != nil { // It holds the Host's networks.
		return errors.New("another version of Kami is being put in place; try again when that is over")
	}
	if err := s.state(account, id, protocol.ProgramRemoving); err != nil {
		return err
	}
	return s.takeAway(context.WithoutCancel(ctx), account, k.Program)
}

func (s *Service) takeAway(ctx context.Context, account string, p protocol.Program) error {
	if err := s.at.dropProgram(ctx, account, p.ID); err != nil {
		return err
	}
	if err := os.Remove(s.programCopy(account, p.ID)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return errors.Join(s.shelf.change(account, p.ID, func(*kept) bool { return false }), s.at.tidyProgram(ctx, p, protocol.Program{}))
}

// mend ends what a crash interrupted.
func (s *Service) mend(ctx context.Context) error {
	s.shelf.mu.Lock()
	type one struct {
		account string
		kept
	}
	var all []one
	for account, programs := range s.shelf.all {
		for _, k := range programs {
			all = append(all, one{account, *k})
		}
	}
	s.shelf.mu.Unlock()
	problems := []error{s.at.tidyCopies()}
	for _, k := range all {
		free, err := s.shelf.take(k.account, k.ID)
		if err != nil {
			continue // The Host was faster.
		}
		problems = append(problems, s.mendOne(ctx, k.account, k.kept))
		free()
	}
	return errors.Join(problems...)
}

func (s *Service) mendOne(ctx context.Context, account string, k kept) error {
	var err error
	switch k.State {
	case protocol.ProgramFetching, protocol.ProgramStarting:
		if k.Port == 0 {
			return errors.Join(s.at.dropProgram(ctx, account, k.ID), s.shelf.change(account, k.ID, func(k *kept) bool {
				k.State, k.Problem = protocol.ProgramFailed, "Kami was restarted while it was being installed. Try it again."
				return true
			}))
		}
	case protocol.ProgramUpdating, protocol.ProgramLoading:
		err = s.returnTo(ctx, account, k.Program, k.Port)
	case protocol.ProgramCopying:
		if !k.Off {
			_, err = s.at.startProgram(ctx, account, k.Program, k.Port)
		}
	case protocol.ProgramRemoving:
		return s.takeAway(ctx, account, k.Program)
	default:
		return nil
	}
	return errors.Join(err, s.settle(ctx, account, k.ID))
}

// joined lets the Host of each account reach its programs, also after it was created again.
func (s *Service) joined(ctx context.Context, account, host string) error {
	s.shelf.mu.Lock()
	var ids []string
	for id, k := range s.shelf.all[account] {
		if k.Port != 0 {
			ids = append(ids, id)
		}
	}
	s.shelf.mu.Unlock()
	var problems []error
	for _, id := range ids {
		problems = append(problems, s.at.join(ctx, account, id, host))
	}
	return errors.Join(problems...)
}

// Programs says what an account has, and how much room there is.
func (s *Service) Programs(ctx context.Context, account string) (protocol.Programs, error) {
	out := protocol.Programs{Programs: []protocol.Running{}, Reserve: least, Local: s.at.onlyHere(ctx)}
	var err error
	if out.Free, err = freeSpace(s.at.folder); err != nil {
		return out, err
	}
	if out.Memory, out.Used, err = s.at.memory(ctx, ""); err != nil {
		return out, err
	}
	s.shelf.mu.Lock()
	var all []kept
	for _, k := range s.shelf.all[account] {
		all = append(all, *k)
	}
	s.shelf.mu.Unlock()
	for _, k := range all {
		one := protocol.Running{ID: k.ID, Name: k.Name, Version: k.Version, State: k.State, Problem: k.Problem, Port: k.Port, Since: k.Since, Address: programAddress(k.Program)}
		if k.Port != 0 {
			one.Local = out.Local
			if k.State == protocol.ProgramRunning && !s.at.programRuns(ctx, account, k.Program) {
				one.State, one.Problem = protocol.ProgramFailed, "it does not run any more"
			}
		}
		out.Programs = append(out.Programs, one)
	}
	slices.SortFunc(out.Programs, func(a, b protocol.Running) int { return strings.Compare(a.Name, b.Name) })
	return out, nil
}

// programDoor is what a Host may ask about programs.
func (s *Service) programDoor(mux *http.ServeMux, account string) {
	mux.HandleFunc("GET /v1/programs", func(w http.ResponseWriter, r *http.Request) {
		all, err := s.Programs(r.Context(), account)
		if err != nil {
			problem(w, err)
			return
		}
		answer(w, http.StatusOK, all)
	})
	mux.HandleFunc("POST /v1/programs", func(w http.ResponseWriter, r *http.Request) {
		var p protocol.Program
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&p); err != nil {
			problem(w, err)
			return
		}
		done(w, s.Put(account, p, r.URL.Query().Get("anyway") == "1"))
	})
	mux.HandleFunc("POST /v1/programs/{id}/{action}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		switch r.PathValue("action") {
		case "start":
			done(w, s.Turn(r.Context(), account, id, true))
		case "stop":
			done(w, s.Turn(r.Context(), account, id, false))
		case "remove":
			done(w, s.Remove(r.Context(), account, id))
		case "load":
			done(w, s.Load(r.Context(), account, id, r.Body))
		default:
			http.NotFound(w, r)
		}
	})
	mux.HandleFunc("GET /v1/programs/{id}/copy", func(w http.ResponseWriter, r *http.Request) {
		out := &started{ResponseWriter: w}
		if err := s.Copy(r.Context(), account, r.PathValue("id"), out); err != nil {
			if out.begun {
				panic(http.ErrAbortHandler)
			}
			problem(w, err)
		}
	})
	mux.HandleFunc("GET /v1/programs/{id}/log", func(w http.ResponseWriter, r *http.Request) {
		k, there := s.shelf.get(account, r.PathValue("id"))
		if !there {
			problem(w, errNoProgram)
			return
		}
		answer(w, http.StatusOK, s.at.programLog(r.Context(), account, k.Program))
	})
}
