package keeper

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/keeper/protocol"
)

// Service is the running recovery service of one installation.
type Service struct {
	*Keeper
	at   *installation
	open map[string]*http.Server // the doors, by account
	// What the watch knows, by account. The Controller has the empty name.
	health map[string]*health
	named  map[string]string // the images that nameLast has named
	// hostImage is the HOST_IMAGE of the installation.
	hostImage string
	looked    time.Time  // when lookDaily tried last
	looking   sync.Mutex // held while a registry is asked

	building sync.Mutex // guards shop
	shop     *workshop
	checks   *lastCheck

	shelf *shelf // the programs beside Kami
}

// AdminSocket is for the commands of whoever runs the installation, in this container.
const AdminSocket = "/run/kami-keeper.sock"

// Open prepares the service.
func Open(ctx context.Context, doors, hostImage string) (*Service, error) {
	engine, err := OpenEngine()
	if err != nil {
		return nil, err
	}
	at, err := openInstallation(ctx, engine, doors)
	if err != nil {
		return nil, err
	}
	store, err := OpenStore(at.folder)
	if err != nil {
		return nil, err
	}
	shelf, err := openShelf(at.folder)
	if err != nil {
		return nil, err
	}
	s := &Service{shelf: shelf, Keeper: &Keeper{store: store, place: at, now: clock.Now}, at: at, open: map[string]*http.Server{}, health: map[string]*health{}, named: map[string]string{}, hostImage: hostImage}
	if err := store.Change(func(state *State) error {
		if state.Code == "" {
			state.Code = rand.Text()[:12]
		}
		for _, account := range state.Accounts {
			if account != nil && account.Step != nil { // The computer may have room again.
				account.Step.Tries = 0
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	if err := s.name(ctx); err != nil {
		return nil, err
	}
	return s, errors.Join(s.release(ctx), s.recovered(), s.awake(ctx))
}

// name finds out what Compose calls the Controller's image.
func (s *Service) name(ctx context.Context) error {
	id, err := s.at.service(ctx, roleController)
	if err != nil {
		return err
	}
	controller, err := s.at.engine.container(ctx, id)
	if err != nil {
		return err
	}
	config, _ := controller["Config"].(object)
	s.at.controllerName, _ = config["Image"].(string)
	if strings.HasPrefix(s.at.controllerName, "sha256:") || s.at.controllerName == "" {
		// This service created the container from an image ID, and saved the name before.
		s.at.controllerName = s.store.Read().ControllerName
	}
	if s.at.controllerName == "" {
		return errors.New("the Controller's container does not name its image")
	}
	return nil
}

// release remembers the images that the installation came with. Somebody can give their
// names to newer ones, which is how an installation is updated by hand: those are the
// release from then on. This service itself changes only the Controller's name, and only to
// images that it knows.
func (s *Service) release(ctx context.Context) error {
	state := s.store.Read()
	for _, account := range state.Accounts {
		if account.Step != nil {
			return nil
		}
	}
	if err := s.adopted(ctx); err != nil {
		return err
	}
	host, err := s.at.engine.image(ctx, s.hostImage)
	if err != nil {
		return fmt.Errorf("the Host image %s: %w", s.hostImage, err)
	}
	controller, err := s.at.engine.image(ctx, s.at.controllerName)
	if err != nil {
		return fmt.Errorf("the Controller image %s: %w", s.at.controllerName, err)
	}
	release := state.Release
	release.Host, _ = host["Id"].(string)
	known := func(image string) bool {
		for _, account := range state.Accounts {
			if slices.ContainsFunc(account.Versions, func(v Version) bool { return v.Controller == image }) {
				return true
			}
		}
		return false
	}
	if id, _ := controller["Id"].(string); !known(id) {
		release.Controller = id
	}
	if state.Adopt != "" { // Its Controller belongs to it, also if a changed one runs.
		for _, account := range state.Accounts {
			for _, version := range account.Versions {
				if version.Release && version.Host == release.Host {
					release.Controller = version.Controller
				}
			}
		}
	}
	if release.Host == state.Release.Host && release.Controller == state.Release.Controller {
		return nil
	}
	release.ID, release.Made, release.Revision, release.Title = Factory, s.now(), "", ""
	names := labelsOf(host)
	if name, _ := names["org.opencontainers.image.version"].(string); name != "" {
		release.Title = "Kami " + strings.TrimPrefix(name, "v")
	}
	if names["io.kami.dirty"] != "true" { // Nobody could fetch the source of that.
		release.Revision, _ = names["org.opencontainers.image.revision"].(string)
	}
	if err := errors.Join(s.at.engine.tag(ctx, release.Host, factoryRepository+roleHost, s.at.project), s.at.engine.tag(ctx, release.Controller, factoryRepository+roleController, s.at.project)); err != nil {
		return err
	}
	if state.Release.Host != "" {
		slog.Info("the installation has a new release", "revision", release.Revision)
	}
	before := ""
	if state.Adopt != "" {
		if before, err = s.replaced(ctx, state); err != nil {
			return err
		}
	}
	return s.store.Change(func(now *State) error {
		if before != "" {
			now.moved(before, state.Release, s.now())
		}
		now.Release, now.ControllerName = release, s.at.controllerName
		return nil
	})
}

// recovered takes over what scripts/recover.sh did while this service did not run.
func (s *Service) recovered() error {
	var problems []error
	for account := range s.store.Read().Accounts {
		path := protocol.RecoveredFile(s.at.doors, account)
		goal, err := os.ReadFile(path)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err == nil {
			err = s.store.ChangeAccount(account, func(_ *State, a *Account) error {
				before, now := a.Running, Factory
				if strings.TrimSpace(string(goal)) == "last" {
					now = a.last()
				}
				a.Running, a.Kept, a.Earlier, a.Step, a.Waiting = now, now, "", nil, nil
				a.tell("returned", before, "you used recover.sh", s.now())
				return nil
			})
		}
		if err == nil {
			err = os.Remove(path)
		}
		problems = append(problems, err)
	}
	return errors.Join(problems...)
}

// nameLast gives the images of the last working versions a name for scripts/recover.sh.
func (s *Service) nameLast(ctx context.Context) error {
	state := s.store.Read()
	for account, a := range state.Accounts {
		last, _ := a.version(a.last())
		last = state.resolve(last)
		for role, image := range map[string]string{roleHost: last.Host, roleController: last.Controller} {
			if s.named[role+account] == image {
				continue
			}
			if err := s.at.engine.tag(ctx, image, lastRepository+role, account); err != nil {
				return err
			}
			s.named[role+account] = image
		}
	}
	return nil
}

// Run ends what a crash interrupted, and then watches until ctx ends.
func (s *Service) Run(ctx context.Context) error {
	admin, err := listen(AdminSocket)
	if err != nil {
		return err
	}
	operator := &http.Server{Handler: s.operator(), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = operator.Serve(admin) }()
	defer operator.Close()
	defer func() {
		for _, door := range s.open {
			_ = door.Close()
		}
	}()
	page := &http.Server{Addr: PageAddress, Handler: s.page(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := page.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("recovery page", "error", err)
		}
	}()
	defer page.Close()
	go func() {
		if err := s.mend(ctx); err != nil {
			slog.Error("programs beside Kami", "error", err)
		}
	}()
	last := ""
	for {
		problem := ""
		if err := errors.Join(s.Check(ctx), s.openDoors(), s.release(ctx), s.watch(ctx), s.nameLast(ctx)); err != nil && ctx.Err() == nil {
			problem = err.Error()
		}
		if problem != "" && problem != last { // It is tried again, and said once.
			slog.Error("recovery service", "error", problem)
		}
		last = problem
		s.lookDaily(ctx)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(3 * time.Second):
		}
	}
}

func listen(path string) (net.Listener, error) {
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	listener, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	return listener, os.Chmod(path, 0o600)
}

// openDoors gives every account's folder a socket and a token.
func (s *Service) openDoors() error {
	names, err := s.at.accounts()
	if err != nil {
		return err
	}
	for _, name := range names {
		if s.open[name] != nil {
			continue
		}
		if err := s.store.ChangeAccount(name, func(*State, *Account) error { return nil }); err != nil {
			return err
		}
		folder, token := filepath.Join(s.at.doors, name), rand.Text()
		if err := writeDurably(filepath.Join(folder, protocol.Token), []byte(token)); err != nil {
			return err
		}
		listener, err := listen(filepath.Join(folder, protocol.Socket))
		if err != nil {
			return err
		}
		door := &http.Server{Handler: guarded(token, s.door(name)), ReadHeaderTimeout: 10 * time.Second}
		s.open[name] = door
		go func() { _ = door.Serve(listener) }()
	}
	return nil
}

func guarded(token string, next http.Handler) http.Handler {
	want := []byte("Bearer " + token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), want) != 1 {
			answer(w, http.StatusUnauthorized, protocol.Problem{Error: "the token is missing"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// door is what one account's Host may ask. Which account it is follows from the socket.
func (s *Service) door(account string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/status", func(w http.ResponseWriter, r *http.Request) {
		status := s.Status(account)
		status.Room = s.room(r.Context())
		answer(w, http.StatusOK, status)
	})
	mux.HandleFunc("POST /v1/install", func(w http.ResponseWriter, r *http.Request) {
		choice, ok := read(w, r)
		if !ok {
			return
		}
		// The Host that asks ends with this, so it cannot wait for the outcome.
		if err := s.may(account, choice.Version); err != nil {
			problem(w, err)
			return
		}
		go func() {
			if err := s.Install(context.Background(), account, choice.Version); err != nil {
				slog.Error("install a version", "account", account, "version", choice.Version, "error", err)
			}
		}()
		w.WriteHeader(http.StatusAccepted)
	})
	mux.HandleFunc("POST /v1/keep", func(w http.ResponseWriter, r *http.Request) {
		if choice, ok := read(w, r); ok {
			done(w, s.Keep(account, choice.Version))
		}
	})
	mux.HandleFunc("GET /v1/source", func(w http.ResponseWriter, r *http.Request) {
		out := &started{ResponseWriter: w}
		if err := s.Source(r.Context(), account, r.URL.Query().Get("release"), out); err != nil {
			if out.begun {
				panic(http.ErrAbortHandler) // so that nobody takes half of it for the whole
			}
			problem(w, err)
		}
	})
	mux.HandleFunc("POST /v1/build", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		done(w, s.Build(account, query.Get("version"), query.Get("title"), query.Get("anyway") == "1", query.Get("on"), r.Body))
	})
	mux.HandleFunc("POST /v1/look", func(w http.ResponseWriter, r *http.Request) { done(w, s.Look(r.Context())) })
	mux.HandleFunc("POST /v1/update", func(w http.ResponseWriter, r *http.Request) {
		if choice, ok := read(w, r); ok {
			done(w, s.Update(account, choice.Version))
		}
	})
	mux.HandleFunc("POST /v1/choose", func(w http.ResponseWriter, r *http.Request) {
		choice, ok := read(w, r)
		if !ok {
			return
		}
		if err := s.may(account, choice.Version); err != nil {
			problem(w, err)
			return
		}
		go func() {
			if err := s.Choose(context.Background(), account, choice.Version, "you chose it", false); err != nil {
				slog.Error("go to another version", "account", account, "version", choice.Version, "error", err)
			}
		}()
		w.WriteHeader(http.StatusAccepted)
	})
	mux.HandleFunc("POST /v1/build/stop", func(w http.ResponseWriter, _ *http.Request) {
		s.StopBuild(account)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /v1/back", func(w http.ResponseWriter, _ *http.Request) {
		go func() {
			if err := s.Back(context.Background(), account, "you chose to go back"); err != nil {
				slog.Error("go back", "account", account, "error", err)
			}
		}()
		w.WriteHeader(http.StatusAccepted)
	})
	s.programDoor(mux, account)
	return mux
}

// started knows whether an answer has begun.
type started struct {
	http.ResponseWriter
	begun bool
}

func (s *started) Write(data []byte) (int, error) {
	s.begun = true
	return s.ResponseWriter.Write(data)
}

// operator is for the commands in this container. They wait for the outcome.
func (s *Service) operator() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /code", func(w http.ResponseWriter, _ *http.Request) { answer(w, http.StatusOK, s.store.Read().Code) })
	mux.HandleFunc("GET /{account}/status", func(w http.ResponseWriter, r *http.Request) {
		answer(w, http.StatusOK, s.Status(r.PathValue("account")))
	})
	mux.HandleFunc("POST /{account}/versions", func(w http.ResponseWriter, r *http.Request) {
		var version Version
		if err := json.NewDecoder(r.Body).Decode(&version); err != nil {
			problem(w, err)
			return
		}
		done(w, s.Add(r.Context(), r.PathValue("account"), version))
	})
	mux.HandleFunc("POST /{account}/{action}", func(w http.ResponseWriter, r *http.Request) {
		account, ctx := r.PathValue("account"), context.WithoutCancel(r.Context())
		switch r.PathValue("action") {
		case "owner":
			done(w, s.store.Change(func(state *State) error {
				if state.Accounts[account] == nil {
					return fmt.Errorf("there is no account %q", account)
				}
				state.Owner = account
				return nil
			}))
		case "install":
			if choice, ok := read(w, r); ok {
				err := s.may(account, choice.Version)
				if err == nil {
					err = s.Install(ctx, account, choice.Version)
				}
				done(w, err)
			}
		case "keep":
			if choice, ok := read(w, r); ok {
				done(w, s.Keep(account, choice.Version))
			}
		case "choose":
			if choice, ok := read(w, r); ok {
				done(w, s.Choose(ctx, account, choice.Version, "you chose it", choice.Version == Factory))
			}
		case "restore":
			if choice, ok := read(w, r); ok { // of a copy
				done(w, s.Restore(ctx, account, choice.Version))
			}
		case "back":
			done(w, s.Back(ctx, account, "you chose to go back"))
		default:
			http.NotFound(w, r)
		}
	})
	return mux
}

// Add makes built images a version of an account. Their names keep Docker from removing them.
func (s *Service) Add(ctx context.Context, account string, version Version) error {
	if !accountName.MatchString(version.ID) || version.ID == Factory {
		return errors.New("a version needs an ID of small letters and digits")
	}
	for role, image := range map[string]*string{roleHost: &version.Host, roleController: &version.Controller} {
		if *image == "" {
			continue
		}
		found, err := s.at.engine.image(ctx, *image)
		if err != nil {
			return err
		}
		*image, _ = found["Id"].(string)
		if err := s.at.engine.tag(ctx, *image, versionRepository+role, account+"-"+version.ID); err != nil {
			return err
		}
	}
	version.Made = s.now()
	return s.store.ChangeAccount(account, func(state *State, a *Account) error {
		version.Revision = state.Release.Revision
		if _, known := a.version(version.ID); known {
			return errors.New("there is such a version already")
		}
		a.Versions = append(a.Versions, version)
		return nil
	})
}

// forget drops the oldest versions of an account that nobody can return to by itself, and
// with their names the images.
func (s *Service) forget(ctx context.Context, account string) error {
	var gone []Version
	if err := s.store.ChangeAccount(account, func(_ *State, a *Account) error {
		gone = a.old(keptVersions)
		a.Versions = slices.DeleteFunc(a.Versions, func(v Version) bool { return slices.ContainsFunc(gone, func(g Version) bool { return g.ID == v.ID }) })
		return nil
	}); err != nil {
		return err
	}
	var problems []error
	for _, version := range gone {
		for _, role := range []string{roleHost, roleController} {
			problems = append(problems, s.at.engine.untag(ctx, versionRepository+role+":"+account+"-"+version.ID))
		}
	}
	return errors.Join(problems...)
}

// may refuses a version that changes the Controller for everybody, unless the account is
// the one that owns the installation.
func (s *Service) may(account, id string) error {
	state := s.store.Read()
	a := state.Accounts[account]
	if a == nil {
		return errUnknown
	}
	to, known := a.version(id)
	if !known {
		return errUnknown
	}
	from, _ := a.version(a.Running)
	if state.resolve(from).Controller != state.resolve(to).Controller && !state.shared(account) {
		return errors.New("this version changes the Controller, which other accounts use too; only the owner of the installation can install it")
	}
	return nil
}

func (s State) shared(account string) bool {
	if s.Owner != "" {
		return s.Owner == account
	}
	return len(s.Accounts) == 1 && s.Accounts[account] != nil
}

// releaseName is what Status calls the release that a version is, or nothing.
func releaseName(version Version) string {
	if version.ID != Factory && !version.Release {
		return ""
	}
	return short(version)
}

// short names a release by its images.
func short(release Version) string {
	sum := sha256.Sum256([]byte(release.Host + release.Controller))
	return hex.EncodeToString(sum[:6])
}

// Status describes the versions of an account.
func (s *Service) Status(account string) protocol.Status {
	state := s.store.Read()
	out := protocol.Status{Protocol: protocol.Version, Running: Factory, Kept: Factory, Revision: state.Release.Revision, Shared: state.shared(account), Release: short(state.Release), Build: s.buildOf(account), Versions: []protocol.Release{}, Events: []protocol.Event{}, Published: s.published()}
	if !state.Looked.IsZero() {
		out.Looked = &state.Looked
	}
	if state.Newer != nil {
		out.Newer = &protocol.Newer{ID: state.Newer.ID, Found: state.Newer.Found}
	}
	if out.Shared { // The page shows every account.
		out.Code = state.Code
	}
	a := state.Accounts[account]
	if a == nil {
		return out
	}
	out.Running, out.Kept = a.Running, a.Kept
	for _, version := range slices.Concat([]Version{state.Release}, a.Versions) {
		out.Versions = append(out.Versions, protocol.Release{ID: version.ID, Title: version.Title, Release: releaseName(version), Controller: version.ID != Factory && version.Controller != "", Made: version.Made})
	}
	if a.Waiting != nil {
		out.Waiting = &protocol.Waiting{Before: a.Waiting.Before, Until: a.Waiting.Until}
	}
	if a.Step != nil {
		out.Phase = a.Step.Phase
	}
	for _, event := range a.Events {
		out.Events = append(out.Events, protocol.Event(event))
	}
	return out
}

func read(w http.ResponseWriter, r *http.Request) (protocol.Choice, bool) {
	var choice protocol.Choice
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&choice); err != nil || choice.Version == "" {
		answer(w, http.StatusBadRequest, protocol.Problem{Error: "name a version"})
		return choice, false
	}
	return choice, true
}

func done(w http.ResponseWriter, err error) {
	if err != nil {
		problem(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func problem(w http.ResponseWriter, err error) {
	answer(w, http.StatusConflict, protocol.Problem{Error: err.Error()})
}

func answer(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
