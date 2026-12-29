package programs

import (
	"bytes"
	"context"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/approvals"
	"kami/internal/connectors"
	"kami/internal/keeper/protocol"
)

// fakeKeeper does at once what the recovery service does in minutes.
type fakeKeeper struct {
	mu     sync.Mutex
	now    protocol.Programs
	recipe map[string]protocol.Program
	data   map[string]string
	log    string
	broken string // a version that does not start
	puts   int
}

func newKeeper() *fakeKeeper {
	return &fakeKeeper{now: protocol.Programs{Local: true, Free: 50e9, Reserve: 1 << 30, Memory: 8e9, Used: 1e9}, recipe: map[string]protocol.Program{}, data: map[string]string{},
		log: `export LISTMONK_ADMIN_API_TOKEN="abc123XYZ"`}
}

func (k *fakeKeeper) Programs(context.Context) (protocol.Programs, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	out := k.now
	out.Programs = append([]protocol.Running{}, k.now.Programs...)
	return out, nil
}

func (k *fakeKeeper) PutProgram(_ context.Context, p protocol.Program, _ bool) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.puts++
	one := protocol.Running{ID: p.ID, Name: p.Name, Version: p.Version, State: protocol.ProgramRunning, Port: 8090, Local: true, Address: "http://program-" + p.ID + ":9000"}
	old := runningOf(k.now, p.ID)
	switch {
	case p.Version == k.broken && old != nil:
		old.Problem = "The update did not work"
		return nil
	case p.Version == k.broken:
		one.State, one.Port, one.Problem = protocol.ProgramFailed, 0, "its part app ends again and again"
	default:
		k.recipe[p.ID] = p
		if old == nil {
			k.data[p.ID] = "empty"
		}
	}
	if old != nil {
		*old = one
	} else {
		k.now.Programs = append(k.now.Programs, one)
	}
	return nil
}

func (k *fakeKeeper) TurnProgram(_ context.Context, id, action string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	one := runningOf(k.now, id)
	switch action {
	case "remove":
		k.now.Programs = nil
		delete(k.data, id)
	case "stop":
		one.State = protocol.ProgramStopped
	case "start":
		one.State = protocol.ProgramRunning
	}
	return nil
}

func (k *fakeKeeper) CopyProgram(_ context.Context, id string) (io.ReadCloser, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.data[id] == "" {
		return nil, errors.New("there is no such program")
	}
	return io.NopCloser(strings.NewReader(k.data[id])), nil
}

func (k *fakeKeeper) LoadProgram(_ context.Context, id string, from io.Reader) error {
	data, err := io.ReadAll(from)
	k.mu.Lock()
	defer k.mu.Unlock()
	k.data[id] = string(data)
	return err
}

func (k *fakeKeeper) ProgramLog(context.Context, string) (map[string]string, error) {
	return map[string]string{"app": k.log}, nil
}

type fakeAccounts struct {
	list []connectors.Connection
	got  []connectors.Input
	fail error
}

func (a *fakeAccounts) Add(_ context.Context, in connectors.Input) (connectors.Connection, error) {
	a.got = append(a.got, in)
	if a.fail != nil {
		return connectors.Connection{}, a.fail
	}
	one := connectors.Connection{ID: in.Service, Service: in.Service, Values: in.Values}
	a.list = append(a.list, one)
	return one, nil
}

func (a *fakeAccounts) Update(_ context.Context, id string, in connectors.Input) (connectors.Connection, error) {
	at := slices.IndexFunc(a.list, func(c connectors.Connection) bool { return c.ID == id })
	maps.Copy(a.list[at].Values, in.Values)
	return a.list[at], nil
}
func (a *fakeAccounts) Remove(context.Context, string) error { a.list = nil; return nil }
func (a *fakeAccounts) List() ([]connectors.Connection, error) {
	return a.list, nil
}

func openTest(t *testing.T, folder string, keeper *fakeKeeper, accounts *fakeAccounts) *Service {
	t.Helper()
	s, err := Open(Options{Folder: folder, Keeper: keeper, Accounts: accounts})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func settle(t *testing.T, s *Service, id string) {
	t.Helper()
	entry, _ := find(id)
	for range 10 {
		more, err := s.tend(t.Context(), entry)
		must(t, err)
		if !more {
			return
		}
	}
	t.Fatal("it never settles")
}

func TestEveryProgramInTheListIsComplete(t *testing.T) {
	if len(Catalog) < 3 {
		t.Fatal("the list is empty")
	}
	for _, entry := range Catalog {
		if entry.About == "" || entry.Licence == "" || entry.Site == "" || entry.First == "" || entry.Category == "" || entry.Disk == 0 || entry.Memory == 0 || entry.Plugin.Service == "" {
			t.Errorf("%s does not say enough", entry.ID)
		}
		p, err := entry.Recipe(map[string]string{"address": "http://localhost:{{port}}", "email": "ana@example.org", "db": "d", "key": "k", "app": "a", "password": "p"})
		if err != nil {
			t.Error(err)
		}
		for _, part := range p.Parts {
			if !strings.Contains(part.Image, "@sha256:") {
				t.Errorf("%s: %s can change under its name", entry.ID, part.Name)
			}
			for _, text := range append(append([]string{}, part.Command...), part.Ready...) {
				if strings.Contains(text, "{{") {
					t.Errorf("%s: %s", entry.ID, text)
				}
			}
		}
		if values := entry.NewSecrets(nil); len(values) != len(entry.Secrets) || values["db"] == "" || values["db"] == entry.NewSecrets(nil)["db"] {
			t.Errorf("%s: the secrets are not made for each installation", entry.ID)
		}
	}
}

func TestAProgramIsInstalledConnectedAndCopiedAtNight(t *testing.T) {
	folder, keeper, accounts := t.TempDir(), newKeeper(), &fakeAccounts{}
	s := openTest(t, folder, keeper, accounts)
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")

	if len(accounts.got) != 1 || accounts.got[0].Values["token"] != "abc123XYZ" || accounts.got[0].Values["site"] != "http://program-listmonk:9000" || *accounts.got[0].Access != connectors.Ask {
		t.Fatalf("connected with %+v", accounts.got)
	}
	var v View
	for _, one := range s.List(t.Context()).Programs {
		if one.ID == "listmonk" {
			v = one
		}
	}
	if v.Address != "http://localhost:8090" || !v.Linked || !v.Local || v.Account != "kami" || v.State != protocol.ProgramRunning {
		t.Errorf("the page shows %+v", v)
	}
	password, err := s.Password("listmonk")
	if err != nil || password == "" || keeper.recipe["listmonk"].Parts[1].Env["LISTMONK_ADMIN_PASSWORD"] != password {
		t.Errorf("the password is %q, %v", password, err)
	}
	if info, err := os.Stat(s.file("listmonk")); err != nil || info.Mode().Perm() != 0o600 {
		t.Error("the secrets can be read by others")
	}

	must(t, s.edit("listmonk", func(k *saved) { k.Copied = time.Now().Add(-48 * time.Hour) }))
	settle(t, s, "listmonk")
	if copies := s.copies("listmonk"); len(copies) != 1 || copies[0].Size != 5 {
		t.Errorf("the night left %+v", copies)
	}
	settle(t, s, "listmonk")
	if len(s.copies("listmonk")) != 1 || len(accounts.got) != 1 {
		t.Error("it is copied or connected again and again")
	}

	// The owner removed the connection: that is their word.
	accounts.list = nil
	settle(t, s, "listmonk")
	settle(t, s, "listmonk")
	if len(accounts.got) != 1 {
		t.Error("a connection that the owner removed came back")
	}
}

func TestARemovedProgramGoesOnWhereItWas(t *testing.T) {
	folder, keeper, accounts := t.TempDir(), newKeeper(), &fakeAccounts{}
	s := openTest(t, folder, keeper, accounts)
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	first, _ := s.Password("listmonk")
	keeper.data["listmonk"] = "2000 people"
	must(t, s.Remove(t.Context(), "listmonk", false))
	if len(accounts.list) != 0 || len(keeper.now.Programs) != 0 {
		t.Error("something of it is still there")
	}

	keeper.log = "" // The key is said only once.
	s = openTest(t, folder, keeper, accounts)
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	if again, _ := s.Password("listmonk"); keeper.data["listmonk"] != "2000 people" || again != first || len(accounts.list) != 1 {
		t.Errorf("after coming back: %q", keeper.data["listmonk"])
	}

	must(t, s.Remove(t.Context(), "listmonk", true))
	if _, err := os.Stat(filepath.Join(folder, "listmonk")); !errors.Is(err, os.ErrNotExist) {
		t.Error("something of the data stayed")
	}
	if _, err := s.Password("listmonk"); err == nil {
		t.Error("the password stayed")
	}
}

func TestOlderDataComesWithItsOwnVersion(t *testing.T) {
	folder, keeper := t.TempDir(), newKeeper()
	s := openTest(t, folder, keeper, &fakeAccounts{})
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	must(t, s.edit("listmonk", func(k *saved) { old := *k.Recipe; old.Version = "6.0.0"; k.Recipe = &old }))
	keeper.data["listmonk"] = "2000 people"
	must(t, s.Remove(t.Context(), "listmonk", false))

	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	if got := keeper.recipe["listmonk"].Version; got != "6.0.0" {
		t.Fatalf("the copy is given to version %s", got)
	}
	settle(t, s, "listmonk")
	entry, _ := find("listmonk")
	if got := keeper.recipe["listmonk"].Version; got != entry.Version || keeper.data["listmonk"] != "2000 people" || s.get("listmonk").Recipe.Version != entry.Version {
		t.Errorf("it ends with version %s and %q", got, keeper.data["listmonk"])
	}
}

func TestAnUpdateThatFailsKeepsTheRecipeThatWorks(t *testing.T) {
	keeper := newKeeper()
	s := openTest(t, t.TempDir(), keeper, &fakeAccounts{})
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	entry, _ := find("listmonk")
	keeper.now.Programs[0].Version, keeper.broken = "6.0.0", entry.Version
	must(t, s.edit("listmonk", func(k *saved) { old := *k.Recipe; old.Version = "6.0.0"; k.Recipe = &old }))
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	if one := s.get("listmonk"); one.Recipe.Version != "6.0.0" || one.Next != nil {
		t.Errorf("it remembers %s", one.Recipe.Version)
	}
	if keeper.puts != 2 {
		t.Errorf("it was tried %d times", keeper.puts-1)
	}
}

func TestAProgramLearnsItsOwnAddress(t *testing.T) {
	keeper := newKeeper()
	s := openTest(t, t.TempDir(), keeper, &fakeAccounts{})
	must(t, s.Install(t.Context(), "twenty", Wish{}))
	settle(t, s, "twenty")
	if got := keeper.recipe["twenty"].Parts[2].Env["SERVER_URL"]; got != "http://localhost:{{port}}" {
		t.Errorf("it is at %s", got)
	}
	for _, wrong := range []string{"crm", "ftp://crm.example.com", "https://crm.example.com/path", "https://a:b@crm.example.com"} {
		if s.SetAddress(t.Context(), "twenty", wrong) == nil {
			t.Errorf("%s was taken", wrong)
		}
	}
	must(t, s.SetAddress(t.Context(), "twenty", "https://crm.example.com/"))
	settle(t, s, "twenty")
	if got := keeper.recipe["twenty"].Parts[2].Env["SERVER_URL"]; got != "https://crm.example.com" {
		t.Errorf("it is at %s", got)
	}
	if keeper.recipe["twenty"].Parts[2].Env["ENCRYPTION_KEY"] != s.get("twenty").Values["key"] {
		t.Error("its key changed with the address")
	}
}

func TestTheFirstAccountNeedsAnAddress(t *testing.T) {
	s := openTest(t, t.TempDir(), newKeeper(), &fakeAccounts{})
	if s.Install(t.Context(), "invoice-ninja", Wish{}) == nil || s.Install(t.Context(), "invoice-ninja", Wish{Email: "ana"}) == nil {
		t.Error("it was installed without an account")
	}
	must(t, s.Install(t.Context(), "invoice-ninja", Wish{Email: "ana@example.org"}))
	settle(t, s, "invoice-ninja")
}

func TestAFailedInstallationCanBeTriedAgain(t *testing.T) {
	keeper := newKeeper()
	entry, _ := find("listmonk")
	keeper.broken = entry.Version
	s := openTest(t, t.TempDir(), keeper, &fakeAccounts{})
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	if more, err := s.tend(t.Context(), entry); more || err != nil {
		t.Errorf("it is still busy: %v", err)
	}
	keeper.broken = ""
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	if v := s.view(entry, keeper.now, true); v.State != protocol.ProgramRunning || v.Problem != "" {
		t.Errorf("the second try: %+v", v)
	}
}

func TestTheOwnerAllowsItWithACard(t *testing.T) {
	waiting = time.Millisecond
	keeper, accounts := newKeeper(), &fakeAccounts{}
	keeper.now.Used = keeper.now.Memory - 100e6 // It is tight, and still the owner's choice.
	desk, err := approvals.Open(approvals.Options{Path: filepath.Join(t.TempDir(), "approvals.db"), Report: func(context.Context, approvals.Request) error { return nil }})
	must(t, err)
	s, err := Open(Options{Folder: t.TempDir(), Keeper: keeper, Accounts: accounts, Approvals: desk})
	must(t, err)
	must(t, desk.Start())
	ctx, cancel := context.WithCancel(t.Context())
	ended := make(chan struct{})
	go func() { defer close(ended); s.Run(ctx) }()
	defer func() { cancel(); <-ended; must(t, desk.Close(context.Background())) }()
	origin := approvals.Origin{Chat: "main"}

	card, err := s.Ask(ctx, origin, "listmonk", "Your newsletter", Wish{})
	must(t, err)
	for _, wanted := range []string{"AGPL", "MB of memory", "tight", "backup"} {
		if !strings.Contains(card.Detail, wanted) {
			t.Errorf("the card does not say %q:\n%s", wanted, card.Detail)
		}
	}
	if keeper.puts != 0 {
		t.Fatal("it was installed before the owner allowed it")
	}
	end := func(r approvals.Request) approvals.Request {
		t.Helper()
		_, err := desk.Answer(r.ID, r.Hash, true)
		must(t, err)
		for range 5000 {
			got, err := desk.Get(r.ID)
			must(t, err)
			if got.State != approvals.Allowed {
				return got
			}
			time.Sleep(time.Millisecond)
		}
		t.Fatal("it does not end")
		return r
	}
	if got := end(card); got.State != approvals.Done || !strings.Contains(got.Outcome, "http://localhost:8090") || strings.Contains(got.Outcome, s.get("listmonk").Values["password"]) {
		t.Errorf("the chat hears %s: %s", got.State, got.Outcome)
	}
	if _, err := s.Ask(ctx, origin, "listmonk", "", Wish{}); err == nil {
		t.Error("it offers what runs already")
	}
	card, err = s.AskRemove(ctx, origin, "listmonk", "", true)
	must(t, err)
	if _, used, err := desk.AnswerTyped("main", "yes", time.Now()); used && err == nil {
		t.Error("a typed yes deleted the data")
	}
	if got := end(card); got.State != approvals.Done || len(keeper.now.Programs) != 0 {
		t.Errorf("removing: %s: %s", got.State, got.Outcome)
	}
}

func TestCopiesAreKeptOnlyWhole(t *testing.T) {
	folder, keeper := t.TempDir(), newKeeper()
	s := openTest(t, folder, keeper, &fakeAccounts{})
	must(t, s.Install(t.Context(), "listmonk", Wish{}))
	settle(t, s, "listmonk")
	for _, name := range []string{"20260101-030000", "20260102-030000", "20260103-030000", "20260104-030000"} {
		must(t, os.WriteFile(filepath.Join(folder, "listmonk", name+copyEnd), []byte("x"), 0o600))
	}
	s.Keeper = halfCopy{keeper}
	if s.Copy(t.Context(), "listmonk") == nil {
		t.Error("half a copy was taken")
	}
	if len(s.copies("listmonk")) != 4 {
		t.Error("an older copy went away for a broken one")
	}
	s.Keeper = keeper
	must(t, s.Copy(t.Context(), "listmonk"))
	if copies := s.copies("listmonk"); len(copies) != copiesKept || copies[0].Size != 5 {
		t.Errorf("%+v", copies)
	}
}

type halfCopy struct{ *fakeKeeper }

func (halfCopy) CopyProgram(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(io.MultiReader(bytes.NewReader([]byte("half")), broken{})), nil
}

type broken struct{}

func (broken) Read([]byte) (int, error) { return 0, errors.New("the connection broke") }

// Kami reaches a program at an address of its own, which the owner's browser cannot open. The
// links in what it reads lead to the other one, also for an account that the owner connected.
func TestLinksLeadToWhereTheOwnerOpensIt(t *testing.T) {
	keeper, accounts := newKeeper(), &fakeAccounts{}
	s := openTest(t, t.TempDir(), keeper, accounts)
	must(t, s.Install(t.Context(), "twenty", Wish{}))
	entry, _ := find("twenty")
	tend := func() { t.Helper(); _, err := s.tend(t.Context(), entry); must(t, err) }
	tend()
	if v := s.view(entry, keeper.now, true); v.Linked {
		t.Fatal("linked before the owner made a key")
	}
	site := runningOf(keeper.now, "twenty").Address
	accounts.list = []connectors.Connection{
		{ID: "cloud", Service: "twenty", Values: map[string]string{"site": "https://api.twenty.com"}},
		{ID: "twenty", Service: "twenty", Values: map[string]string{"site": site}},
	}
	tend()
	if got := accounts.list[1].Values["open"]; got != "http://localhost:8090" {
		t.Fatal("open at", got)
	}
	if accounts.list[0].Values["open"] != "" {
		t.Fatal("another account was changed")
	}
	must(t, s.SetAddress(t.Context(), "twenty", "https://crm.example.com"))
	tend()
	if got := accounts.list[1].Values["open"]; got != "https://crm.example.com" {
		t.Fatal("open at", got)
	}
	if v := s.view(entry, keeper.now, true); !v.Linked {
		t.Fatal("not linked")
	}
}
