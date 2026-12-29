package programs

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/approvals"
	"kami/internal/connectors"
	"kami/internal/keeper/protocol"
)

// The kinds of cards. Removing a program deletes its data, so only the owner's button does that.
const (
	InstallKind = "program.install"
	RemoveKind  = "program.remove"
)

var (
	ErrUnknown = errors.New("Kami has no such program")
	ErrNotHere = errors.New("this program is not installed")
	errBusy    = errors.New("something is being done with this program; wait until it is over")
)

// Keeper is the recovery service, which alone reaches Docker.
type Keeper interface {
	Programs(context.Context) (protocol.Programs, error)
	PutProgram(ctx context.Context, p protocol.Program, anyway bool) error
	TurnProgram(ctx context.Context, id, action string) error
	CopyProgram(ctx context.Context, id string) (io.ReadCloser, error)
	LoadProgram(ctx context.Context, id string, from io.Reader) error
	ProgramLog(ctx context.Context, id string) (map[string]string, error)
}

// Accounts are the connections of this Kami.
type Accounts interface {
	Add(context.Context, connectors.Input) (connectors.Connection, error)
	Remove(ctx context.Context, id string) error
	List() ([]connectors.Connection, error)
	Update(ctx context.Context, id string, in connectors.Input) (connectors.Connection, error)
}

type Options struct {
	Folder    string // of Kami's private data, which is in the backup
	Keeper    Keeper
	Accounts  Accounts
	Approvals *approvals.Service
	Changed   func() // after every step
}

// saved is what the Host keeps of an installation. It stays after a program was removed with a
// copy of its data, because the copy is worth nothing without the secrets.
type saved struct {
	ID      string            `json:"id"`
	Values  map[string]string `json:"values"` // the secrets, the mail address and the token
	Address string            `json:"address,omitempty"`
	// Wanted says that it should be there. Recipe is the one that last worked, and Load the
	// copy that has to be put in first.
	Wanted     bool              `json:"wanted"`
	Recipe     *protocol.Program `json:"recipe,omitempty"`
	Load       string            `json:"load,omitempty"`
	Next       *protocol.Program `json:"next,omitempty"` // was given to the recovery service, and has not worked yet
	Connection string            `json:"connection,omitempty"`
	Unplugged  bool              `json:"unplugged,omitempty"` // the owner removed the connection
	Copied     time.Time         `json:"copied,omitzero"`     // when a copy was last tried
	Problem    string            `json:"problem,omitempty"`   // of a copy or the connection
}

type Service struct {
	Options
	mu     sync.Mutex
	saved  map[string]*saved
	origin string // the name at which the owner opened Kami last
	wake   chan struct{}
	turn   sync.Mutex // One thing is done at a time.
}

// Open must come before the approvals are started.
func Open(o Options) (*Service, error) {
	s := &Service{Options: o, saved: map[string]*saved{}, wake: make(chan struct{}, 1)}
	for _, entry := range Catalog {
		data, err := os.ReadFile(s.file(entry.ID))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		one := &saved{}
		if err == nil {
			err = json.Unmarshal(data, one)
		}
		if err != nil {
			return nil, fmt.Errorf("read what is known of %s: %w", entry.Name, err)
		}
		s.saved[entry.ID] = one
	}
	if o.Approvals != nil {
		o.Approvals.Register(InstallKind, s.allowed)
		o.Approvals.RegisterButtonOnly(RemoveKind, s.removed)
		o.Approvals.Resumes(InstallKind)
		o.Approvals.Resumes(RemoveKind)
	}
	return s, nil
}

func (s *Service) folder(id string) string { return filepath.Join(s.Folder, id) }
func (s *Service) file(id string) string   { return filepath.Join(s.folder(id), "program.json") }

func (s *Service) get(id string) saved {
	s.mu.Lock()
	defer s.mu.Unlock()
	if one := s.saved[id]; one != nil {
		return *one
	}
	return saved{ID: id}
}

func (s *Service) edit(id string, change func(*saved)) error {
	s.mu.Lock()
	one := saved{ID: id}
	if old := s.saved[id]; old != nil {
		one = *old
	}
	change(&one)
	err := writeFile(s.file(id), one)
	if err == nil {
		s.saved[id] = &one
	}
	s.mu.Unlock()
	if err == nil && s.Changed != nil {
		s.Changed()
	}
	return err
}

func writeFile(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path+".new", data, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".new", path)
}

// SetOrigin remembers under which name the owner reaches Kami.
func (s *Service) SetOrigin(address string) {
	if u, err := url.Parse(address); err == nil && u.Hostname() != "" {
		s.mu.Lock()
		s.origin = u.Hostname()
		s.mu.Unlock()
	}
}

// addressOf is where the owner opens a program. The recovery service puts the port in.
func (s *Service) addressOf(one saved, local bool) string {
	if one.Address != "" {
		return one.Address
	}
	s.mu.Lock()
	name := s.origin
	s.mu.Unlock()
	if local || name == "" {
		name = "localhost"
	}
	return "http://" + name + ":" + protocol.PortHere
}

// Room is what a program takes here and what there is.
type Room struct {
	Free       uint64 `json:"free"`
	Reserve    uint64 `json:"reserve"`
	Memory     int64  `json:"memory"`
	FreeMemory int64  `json:"freeMemory"`
}

type Copy struct {
	Name string    `json:"name"`
	At   time.Time `json:"at"`
	Size int64     `json:"size"`
}

// View is a program as the owner sees it.
type View struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	About    string `json:"about"`
	Licence  string `json:"licence"`
	Site     string `json:"site"`
	Hosted   string `json:"hosted,omitempty"`
	Version  string `json:"version"`
	Memory   int64  `json:"memory"`
	Disk     uint64 `json:"disk"`
	// NeedsEmail asks for the mail address of the first account.
	NeedsEmail bool   `json:"needsEmail,omitempty"`
	Tight      string `json:"tight,omitempty"` // what is missing here: disk, memory or both
	First      string `json:"first"`
	// What follows is empty unless it is installed.
	State   string `json:"state,omitempty"`
	Problem string `json:"problem,omitempty"`
	Runs    string `json:"runs,omitempty"` // the version that runs
	Address string `json:"address,omitempty"`
	Local   bool   `json:"local,omitempty"` // only this computer reaches the address
	Own     bool   `json:"own,omitempty"`   // the owner entered the address
	Account string `json:"account,omitempty"`
	Service string `json:"service"` // its plugin
	Linked  bool   `json:"linked,omitempty"`
	Copies  []Copy `json:"copies"`
}

// Listing is all of it.
type Listing struct {
	Programs []View `json:"programs"`
	Room     Room   `json:"room"`
	// Unavailable says why no program can run here.
	Unavailable string `json:"unavailable,omitempty"`
}

func (s *Service) List(ctx context.Context) Listing {
	out := Listing{Programs: []View{}}
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		out.Unavailable = err.Error()
	}
	out.Room = Room{Free: now.Free, Reserve: now.Reserve, Memory: now.Memory, FreeMemory: max(0, now.Memory-now.Used)}
	for _, entry := range Catalog {
		out.Programs = append(out.Programs, s.view(entry, now, err == nil))
	}
	return out
}

func (s *Service) view(entry Entry, now protocol.Programs, known bool) View {
	one := s.get(entry.ID)
	v := View{ID: entry.ID, Name: entry.Name, Category: entry.Category, About: entry.About, Licence: entry.Licence, Site: entry.Site, Hosted: entry.Hosted,
		Version: entry.Version, Memory: entry.Memory, Disk: entry.Disk, NeedsEmail: entry.uses("email"), First: entry.First, Service: entry.Plugin.Service, Copies: s.copies(entry.ID)}
	running := runningOf(now, entry.ID)
	if running == nil {
		if known {
			v.Tight = tight(entry, now)
			if one.Wanted {
				v.Problem = cmp.Or(one.Problem, "It is not there any more. Install it again; its last copy is used.")
			}
		}
		return v
	}
	v.State, v.Runs, v.Problem, v.Local = running.State, running.Version, cmp.Or(running.Problem, one.Problem), running.Local
	_, v.Linked = s.account(entry, one, running.Address)
	if running.Port != 0 {
		v.Address = strings.ReplaceAll(s.addressOf(one, running.Local), protocol.PortHere, strconv.Itoa(running.Port))
	}
	v.Own = one.Address != ""
	if entry.Account != nil {
		v.Account = strings.ReplaceAll(entry.Account.User, "{{email}}", one.Values["email"])
	}
	return v
}

// account is the connection to a program: the one that Kami made, or one of the owner's with
// the address that the program has for Kami.
func (s *Service) account(entry Entry, one saved, address string) (connectors.Connection, bool) {
	if s.Accounts == nil {
		return connectors.Connection{}, false
	}
	list, err := s.Accounts.List()
	at := slices.IndexFunc(list, func(c connectors.Connection) bool {
		return c.ID == one.Connection || c.Service == entry.Plugin.Service && address != "" && c.Values["site"] == address
	})
	if err != nil || at < 0 {
		return connectors.Connection{}, false
	}
	return list[at], true
}

func runningOf(now protocol.Programs, id string) *protocol.Running {
	at := slices.IndexFunc(now.Programs, func(r protocol.Running) bool { return r.ID == id })
	if at < 0 {
		return nil
	}
	return &now.Programs[at]
}

func tight(entry Entry, now protocol.Programs) string {
	disk, memory := now.Free < entry.Disk+now.Reserve, now.Memory-now.Used < entry.Memory
	switch {
	case disk && memory:
		return "both"
	case disk:
		return "disk"
	case memory:
		return "memory"
	}
	return ""
}

// Password of the first account, for the owner's own page. No agent gets it.
func (s *Service) Password(id string) (string, error) {
	entry, known := find(id)
	if !known {
		return "", ErrUnknown
	}
	if entry.Account == nil {
		return "", errors.New("whoever opens it first makes the account")
	}
	if password := s.get(id).Values[entry.Account.Secret]; password != "" {
		return password, nil
	}
	return "", ErrNotHere
}

// Wish is what the owner decides when a program is installed.
type Wish struct {
	Email string `json:"email,omitempty"`
	Fresh bool   `json:"fresh,omitempty"` // leave a kept copy alone and start without data
}

var mailAddress = regexp.MustCompile(`^[^@\s"'<>]+@[^@\s"'<>]+$`)

// Install begins to install a program, or to bring the one that runs to the version that Kami
// offers. The rest happens in the background.
func (s *Service) Install(ctx context.Context, id string, wish Wish) error {
	entry, known := find(id)
	if !known {
		return ErrUnknown
	}
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return err
	}
	running := runningOf(now, id)
	if running != nil && running.State == protocol.ProgramFailed && running.Port == 0 {
		running = nil // Nothing of it is there but the reason.
	}
	one := s.get(id)
	values := map[string]string{}
	for name, value := range one.Values {
		values[name] = value
	}
	load, copies := "", s.copies(id)
	if running == nil {
		if entry.uses("email") && (values["email"] == "" || wish.Email != "") {
			if !mailAddress.MatchString(wish.Email) {
				return errors.New("enter the mail address for its first account")
			}
			values["email"] = wish.Email
		}
		switch {
		case len(copies) > 0 && one.Recipe != nil && !wish.Fresh:
			load = copies[0].Name
		default: // Nothing older fits to new secrets.
			email := values["email"]
			values = map[string]string{}
			if email != "" {
				values["email"] = email
			}
			one.Recipe = nil
		}
	}
	values = entry.NewSecrets(values)
	recipe := protocol.Program{}
	if load != "" {
		recipe = *one.Recipe // The copy fits to that version. The newer one follows.
	} else if recipe, err = s.recipe(entry, saved{ID: id, Values: values, Address: one.Address}, now); err != nil {
		return err
	}
	if err := s.edit(id, func(k *saved) {
		k.Values, k.Wanted, k.Load, k.Next, k.Problem = values, true, load, &recipe, ""
		if running == nil {
			k.Recipe, k.Connection, k.Unplugged, k.Copied = one.Recipe, "", false, clock.Now()
		}
	}); err != nil {
		return err
	}
	// The owner saw what the computer has before they decided.
	if err := s.Keeper.PutProgram(ctx, recipe, true); err != nil {
		return err
	}
	s.poke()
	return nil
}

func (s *Service) put(ctx context.Context, id string, p protocol.Program) error {
	if err := s.edit(id, func(k *saved) { k.Next = &p }); err != nil {
		return err
	}
	return s.Keeper.PutProgram(ctx, p, true)
}

func (s *Service) recipe(entry Entry, one saved, now protocol.Programs) (protocol.Program, error) {
	values := map[string]string{"address": s.addressOf(one, now.Local)}
	for name, value := range one.Values {
		values[name] = value
	}
	return entry.Recipe(values)
}

func (s *Service) poke() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
	if s.Changed != nil {
		s.Changed()
	}
}

// SetAddress is for an owner who gives a program an address of its own, by a proxy or a tunnel.
func (s *Service) SetAddress(ctx context.Context, id, address string) error {
	entry, known := find(id)
	if !known {
		return ErrUnknown
	}
	address = strings.TrimRight(strings.TrimSpace(address), "/")
	if address != "" {
		u, err := url.Parse(address)
		if err != nil || u.Scheme != "https" && u.Scheme != "http" || u.Host == "" || u.Path != "" || u.RawQuery != "" || u.User != nil {
			return errors.New("enter an address such as https://crm.example.com")
		}
	}
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return err
	}
	running := runningOf(now, id)
	if running == nil || running.Port == 0 {
		return ErrNotHere
	}
	before := s.get(id)
	if before.Address == address {
		return nil
	}
	if err := s.edit(id, func(k *saved) { k.Address = address }); err != nil {
		return err
	}
	if !entry.uses("address") || before.Recipe == nil {
		return nil
	}
	// It has to know its address. Its version stays, because the owner did not ask for another.
	old := Entry{Program: *before.Recipe}
	if running.Version == entry.Version {
		old = entry
	}
	next, err := s.recipe(old, s.get(id), now)
	if err == nil && old.uses("address") {
		err = s.put(ctx, id, next)
	} else if err == nil {
		err = errors.New("update the program first; then it can take this address")
	}
	if err != nil {
		return errors.Join(err, s.edit(id, func(k *saved) { k.Address = before.Address }))
	}
	s.poke()
	return nil
}

// Turn starts or stops a program.
func (s *Service) Turn(ctx context.Context, id string, on bool) error {
	if _, known := find(id); !known {
		return ErrUnknown
	}
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	defer s.poke()
	return s.Keeper.TurnProgram(ctx, id, map[bool]string{true: "start", false: "stop"}[on])
}

// Remove takes a program away. Unless the owner wants nothing of it, a copy of its data stays,
// and the next installation begins with that.
func (s *Service) Remove(ctx context.Context, id string, forget bool) error {
	entry, known := find(id)
	if !known {
		return ErrUnknown
	}
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return err
	}
	running, address := runningOf(now, id), ""
	if running != nil {
		address = running.Address
	}
	if !forget && running != nil && running.Port != 0 {
		if err := s.copy(ctx, id); err != nil {
			return fmt.Errorf("its data could not be copied, so it stays: %w", err)
		}
	}
	if running != nil {
		if err := s.Keeper.TurnProgram(ctx, id, "remove"); err != nil {
			return err
		}
	}
	if linked, there := s.account(entry, s.get(id), address); there {
		if err := s.Accounts.Remove(ctx, linked.ID); err != nil {
			return err
		}
	}
	if !forget {
		return s.edit(id, func(k *saved) { k.Wanted, k.Load, k.Connection, k.Problem = false, "", "", "" })
	}
	s.mu.Lock()
	delete(s.saved, id)
	err = os.RemoveAll(s.folder(id))
	s.mu.Unlock()
	if s.Changed != nil {
		s.Changed()
	}
	return err
}

// Restore puts an older copy in the place of the data. The recovery service keeps the data from
// before until that has worked.
func (s *Service) Restore(ctx context.Context, id, name string) error {
	if !slices.ContainsFunc(s.copies(id), func(c Copy) bool { return c.Name == name }) {
		return errors.New("there is no such copy")
	}
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	defer s.poke()
	return s.load(ctx, id, name)
}

func (s *Service) load(ctx context.Context, id, name string) error {
	file, err := os.Open(filepath.Join(s.folder(id), name))
	if err != nil {
		return err
	}
	defer file.Close()
	return s.Keeper.LoadProgram(ctx, id, file)
}

// Copy makes a copy now.
func (s *Service) Copy(ctx context.Context, id string) error {
	if !s.turn.TryLock() {
		return errBusy
	}
	defer s.turn.Unlock()
	defer s.poke()
	return s.copy(ctx, id)
}

const (
	copiesKept = 3
	copyEnd    = ".tar.gz"
)

// copies lists them, the newest first.
func (s *Service) copies(id string) []Copy {
	out := []Copy{}
	entries, _ := os.ReadDir(s.folder(id))
	for _, entry := range entries {
		name, found := strings.CutSuffix(entry.Name(), copyEnd)
		at, err := time.Parse("20060102-150405", name)
		if info, statErr := entry.Info(); found && err == nil && statErr == nil {
			out = append(out, Copy{Name: entry.Name(), At: at, Size: info.Size()})
		}
	}
	slices.Reverse(out)
	return out
}

func (s *Service) copy(ctx context.Context, id string) error {
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return err
	}
	had := s.copies(id)
	if len(had) > 0 && now.Free < now.Reserve+3*uint64(had[0].Size) { // It is made twice for a moment.
		return errors.New("Docker's disk has too little room for a copy")
	}
	from, err := s.Keeper.CopyProgram(ctx, id)
	if err != nil {
		return err
	}
	defer from.Close()
	if err := os.MkdirAll(s.folder(id), 0o700); err != nil {
		return err
	}
	path := filepath.Join(s.folder(id), clock.Now().UTC().Format("20060102-150405")+copyEnd)
	file, err := os.OpenFile(path+".new", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer os.Remove(path + ".new")
	_, err = io.Copy(file, from)
	if err := errors.Join(err, file.Sync(), file.Close()); err != nil {
		return err
	}
	if err := os.Rename(path+".new", path); err != nil {
		return err
	}
	for _, old := range s.copies(id)[min(copiesKept, len(s.copies(id))):] {
		if err := os.Remove(filepath.Join(s.folder(id), old.Name)); err != nil {
			return err
		}
	}
	return nil
}

// Run finishes what was begun, connects what runs, and copies the data each night, until ctx ends.
func (s *Service) Run(ctx context.Context) {
	last := map[string]string{}
	for {
		working := false
		for _, entry := range Catalog {
			if !s.get(entry.ID).Wanted {
				continue
			}
			more, err := s.tend(ctx, entry)
			working = working || more
			problem := ""
			if err != nil && ctx.Err() == nil {
				problem = err.Error()
			}
			if problem != last[entry.ID] {
				if problem != "" {
					slog.Error("a program beside Kami", "program", entry.ID, "error", problem)
				}
				last[entry.ID] = problem
				if err := s.edit(entry.ID, func(k *saved) { k.Problem = problem }); err != nil {
					slog.Error("save the state of a program", "program", entry.ID, "error", err)
				}
			}
		}
		wait := 5 * time.Minute
		if working {
			wait = 3 * time.Second
		}
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-time.After(wait):
		}
	}
}

// tend does the next step for one program. More says that another one follows soon.
func (s *Service) tend(ctx context.Context, entry Entry) (more bool, err error) {
	if !s.turn.TryLock() {
		return true, nil
	}
	defer s.turn.Unlock()
	now, err := s.Keeper.Programs(ctx)
	if err != nil {
		return false, err
	}
	running := runningOf(now, entry.ID)
	if running == nil || running.State == protocol.ProgramFailed || running.State == protocol.ProgramStopped {
		return false, nil // Its own words say why, or the owner knows.
	}
	if running.State != protocol.ProgramRunning {
		return true, nil
	}
	one := s.get(entry.ID)
	if one.Load != "" {
		if err := s.load(ctx, entry.ID, one.Load); err != nil {
			// The new and empty one stays as it is, and nothing copies it over the older data.
			return false, fmt.Errorf("its older data could not be put back: %w", err)
		}
		if err := s.edit(entry.ID, func(k *saved) { k.Load, k.Next = "", nil }); err != nil {
			return false, err
		}
		next, err := s.recipe(entry, one, now)
		if err == nil && running.Version != entry.Version {
			err = s.put(ctx, entry.ID, next)
		}
		return true, err
	}
	if one.Next != nil { // What the recovery service went back from is forgotten.
		if err := s.edit(entry.ID, func(k *saved) {
			if running.Version == k.Next.Version && running.Problem == "" {
				k.Recipe = k.Next
			}
			k.Next = nil
		}); err != nil {
			return false, err
		}
		one = s.get(entry.ID)
	}
	if err := s.connect(ctx, entry, one, running.Address); err != nil {
		return false, fmt.Errorf("Kami could not connect to it: %w", err)
	}
	// Links in what Kami read there lead to where the owner opens it.
	open := strings.ReplaceAll(s.addressOf(one, running.Local), protocol.PortHere, strconv.Itoa(running.Port))
	if linked, there := s.account(entry, s.get(entry.ID), running.Address); there && linked.Values["open"] != open {
		if _, err := s.Accounts.Update(ctx, linked.ID, connectors.Input{Values: map[string]string{"open": open}}); err != nil {
			return false, fmt.Errorf("Kami could not connect to it: %w", err)
		}
	}
	if at := clock.Now(); due(one.Copied, at) {
		if err := s.edit(entry.ID, func(k *saved) { k.Copied = at }); err != nil {
			return false, err
		}
		if err := s.copy(ctx, entry.ID); err != nil {
			return false, fmt.Errorf("last night's copy of its data: %w", err)
		}
	}
	return false, nil
}

// due says that a night has begun since the last copy, or that far too much time has passed.
func due(last, now time.Time) bool {
	hour := now.Hour()
	return now.Sub(last) > 12*time.Hour && hour >= 2 && hour < 6 || now.Sub(last) > 36*time.Hour
}

// connect makes the connection that a program needs no owner for.
func (s *Service) connect(ctx context.Context, entry Entry, one saved, address string) error {
	if len(entry.Plugin.Values) == 0 || s.Accounts == nil || one.Unplugged {
		return nil
	}
	if one.Connection != "" {
		if _, there := s.account(entry, one, address); !there { // The owner removed it, which is their word.
			return s.edit(entry.ID, func(k *saved) { k.Unplugged = true })
		}
		return nil
	}
	if from := entry.Plugin.Token; from != nil && one.Values["token"] == "" {
		log, err := s.Keeper.ProgramLog(ctx, entry.ID)
		if err != nil {
			return err
		}
		found := regexp.MustCompile(from.Find).FindStringSubmatch(log[from.Part])
		if len(found) < 2 {
			return errors.New("it did not say its key")
		}
		values := map[string]string{"token": found[1]}
		for name, value := range one.Values {
			values[name] = value
		}
		one.Values = values
		if err := s.edit(entry.ID, func(k *saved) { k.Values = values }); err != nil {
			return err
		}
	}
	values := map[string]string{"site": address}
	for name, text := range entry.Plugin.Values {
		values[name] = placeholder.ReplaceAllStringFunc(text, func(found string) string { return one.Values[found[2:len(found)-2]] })
	}
	access := connectors.Ask
	made, err := s.Accounts.Add(ctx, connectors.Input{Service: entry.Plugin.Service, Method: connectors.Token, Access: &access, Values: values})
	if err != nil {
		return err
	}
	return s.edit(entry.ID, func(k *saved) { k.Connection = made.ID })
}
