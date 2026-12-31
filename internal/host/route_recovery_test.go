package host

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/enginebridge"
	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
)

func TestRouteRecoveryWarnsOnceEscalatesAndClears(t *testing.T) {
	now := routesNow
	window := driver.Window{Name: "5h", UsedPercent: 92, ResetsAt: routesNow.Add(2 * time.Hour)}
	quota := driver.Quota{Known: true, Windows: []driver.Window{window}, CheckedAt: routesNow}
	var notices, events []string
	t.Setenv("TZ", "Asia/Shanghai") // Where the owner is.
	path := filepath.Join(t.TempDir(), "warnings.json")
	recovery := func() *routeRecovery {
		return &routeRecovery{path: path, now: func() time.Time { return now },
			status: func() ([]cliagents.AccountStatus, error) {
				return []cliagents.AccountStatus{routeAccount(cliagents.Claude, "home", quota)}, nil
			},
			notice:  func(text string) error { notices = append(notices, text); return nil },
			publish: func(name string, _ any) { events = append(events, name) }}
	}
	r := recovery()
	ctx := context.Background()
	for range 2 {
		if err := r.check(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if len(notices) != 1 || !strings.Contains(notices[0], "8% of its 5h limit left") || !strings.Contains(notices[0], "at 22:00, ") {
		t.Fatalf("notices %q", notices)
	}
	// A restart does not warn again about the same window.
	if err := recovery().check(ctx); err != nil || len(notices) != 1 {
		t.Fatalf("a restart repeated the warning: %q %v", notices, err)
	}
	// Nor does one after which the limits are not read yet.
	read := quota
	restarted := recovery()
	quota = driver.Quota{}
	if err := restarted.check(ctx); err != nil {
		t.Fatal(err)
	}
	quota = read
	if err := restarted.check(ctx); err != nil || len(notices) != 1 {
		t.Fatalf("a restart before the limits were read repeated the warning: %q %v", notices, err)
	}
	quota.Windows[0].UsedPercent = 100
	if err := r.check(ctx); err != nil || len(notices) != 2 || !strings.Contains(notices[1], "used up") {
		t.Fatalf("exhaustion was not escalated: %q %v", notices, err)
	}
	// The window begins again; the warning clears without a notice.
	now = routesNow.Add(3 * time.Hour)
	if err := r.check(ctx); err != nil || len(notices) != 2 || events[len(events)-1] != "route.warning.cleared" {
		t.Fatalf("not cleared: %q %q %v", notices, events, err)
	}
	// An opaque account that says only that it is blocked is warned about once.
	quota = driver.Quota{Known: false, Blocked: true}
	if err := r.check(ctx); err != nil || len(notices) != 3 || !strings.Contains(notices[2], "limit") {
		t.Fatalf("opaque exhaustion %q %v", notices, err)
	}
}

func TestRouteRecoveryIsQuietWhileAnotherAccountCanGoOn(t *testing.T) {
	full := driver.Quota{Known: true, CheckedAt: routesNow, Windows: []driver.Window{{Name: "weekly", UsedPercent: 100, ResetsAt: routesNow.Add(time.Hour)}}}
	other := driver.Quota{Known: true, CheckedAt: routesNow, Windows: []driver.Window{{Name: "weekly", UsedPercent: 20, ResetsAt: routesNow.Add(time.Hour)}}}
	var notices, events []string
	fixed := ""
	recovery := func() *routeRecovery {
		return &routeRecovery{now: func() time.Time { return routesNow },
			status: func() ([]cliagents.AccountStatus, error) {
				return []cliagents.AccountStatus{routeAccount(cliagents.Claude, "home", full), routeAccount(cliagents.Codex, "work", other)}, nil
			},
			fixed:   func(account cliagents.Account) bool { return fixed == account.ID },
			notice:  func(text string) error { notices = append(notices, text); return nil },
			publish: func(name string, _ any) { events = append(events, name) }}
	}
	r := recovery()
	if err := r.check(context.Background()); err != nil || len(notices) != 0 || len(events) != 1 {
		t.Fatalf("notices %q, events %q, %v", notices, events, err)
	}
	// The last one that could go on is used up too: now the owner has to know.
	other.Windows[0].UsedPercent = 100
	if err := r.check(context.Background()); err != nil || len(notices) != 1 || !strings.Contains(notices[0], "used up") || strings.Contains(notices[0], "goes on") {
		t.Fatalf("notices %q, %v", notices, err)
	}
	// Another account than the owner's only choice does not matter.
	other.Windows[0].UsedPercent, fixed, notices = 20, "work", nil
	if err := recovery().check(context.Background()); err != nil || len(notices) != 0 {
		t.Fatalf("not chosen: notices %q, %v", notices, err)
	}
	// Chats that stay on the owner's choice do not move to another account.
	fixed = "home"
	if err := recovery().check(context.Background()); err != nil || len(notices) != 1 {
		t.Fatalf("fixed: notices %q, %v", notices, err)
	}
}

func TestRouteRecoveryIsQuietWhileOneKindOfModelIsLeft(t *testing.T) {
	window := func(name string, used float64) driver.Window {
		return driver.Window{Name: name, UsedPercent: used, ResetsAt: routesNow.Add(time.Hour)}
	}
	agy := driver.Quota{Known: true, CheckedAt: routesNow, Windows: []driver.Window{window("weekly Claude and GPT models", 100), window("weekly Gemini Models", 8)}}
	claude := driver.Quota{Known: true, CheckedAt: routesNow, Windows: []driver.Window{window("5h", 100)}, Blocked: true}
	var notices []string
	accounts := func() []cliagents.AccountStatus {
		return []cliagents.AccountStatus{routeAccount(cliagents.Agy, "agy", agy), routeAccount(cliagents.Claude, "home", claude)}
	}
	r := &routeRecovery{now: func() time.Time { return routesNow }, status: func() ([]cliagents.AccountStatus, error) { return accounts(), nil },
		notice: func(text string) error { notices = append(notices, text); return nil }}
	// Claude is used up, and Antigravity still has Gemini.
	if err := r.check(context.Background()); err != nil || len(notices) != 0 {
		t.Fatalf("notices %q, %v", notices, err)
	}
	agy.Windows = []driver.Window{window("weekly Claude and GPT models", 100), window("weekly Gemini Models", 100)}
	agy.Blocked = true
	if err := r.check(context.Background()); err != nil || len(notices) != 1 || !strings.Contains(notices[0], "Gemini") {
		t.Fatalf("notices %q, %v", notices, err)
	}
}

func TestRouteRecoveryKeepsWorkWhenNothingQualifiesAndWakesItOnce(t *testing.T) {
	h := newHandoffChat(t)
	h.use(claudeHome)
	h.say("List three trains")
	used := &enginebridge.Error{Code: driver.QuotaUsedUp, Message: "used up", ResetsAt: routesNow.Add(time.Hour)}
	h.engine.fail["home"], h.engine.fail["work"] = used, used
	_, err := h.loop.RunTextTurn(context.Background(), "Book the second")
	var none *NoRoute
	if !errors.As(err, &none) || len(none.Reasons) < 2 || none.ResetsAt.IsZero() || !strings.Contains(none.Error(), "Kami will go on") {
		t.Fatalf("all routes failing gave %v", err)
	}
	if _, stalled := h.convs.recovery.Stalled()[h.chat]; !stalled {
		t.Fatal("the chat's work was not kept")
	}
	now := routesNow
	woken := 0
	r := h.convs.recovery
	r.now = func() time.Time { return now }
	r.eligible = func(string) bool { return h.engine.fail["work"] == nil }
	r.wake = func(context.Context, string) error { woken++; return nil }
	if err := r.check(context.Background()); err != nil || woken != 0 {
		t.Fatalf("woke while nothing works: %d %v", woken, err)
	}
	delete(h.engine.fail, "work")
	_ = r.check(context.Background())
	_ = r.check(context.Background())
	if woken != 1 {
		t.Fatalf("woken %d times", woken)
	}
	// The woken turn goes on with the owner's message, on the account that works.
	if got := h.say("A route can work again."); !strings.HasPrefix(got, "codex answers") {
		t.Fatalf("after waking %q", got)
	}
	codex := h.session("codex")
	if !strings.Contains(codex.inputs[0], "Book the second") {
		t.Fatalf("the kept request did not reach Codex: %q", codex.inputs)
	}
}

func TestRouteRecoveryHonorsAFixedRoute(t *testing.T) {
	h := newHandoffChat(t)
	h.use(claudeHome)
	if err := h.settings.Update(context.Background(), func(d *accountsettings.Data) error { d.Routes.Fixed = true; return nil }); err != nil {
		t.Fatal(err)
	}
	h.engine.fail["home"] = &enginebridge.Error{Code: driver.SignInNeeded, Message: "signed out"}
	if _, err := h.loop.RunTextTurn(context.Background(), "Hello"); err == nil {
		t.Fatal("a fixed route moved to another account")
	}
	if h.session("codex") != nil {
		t.Fatal("Codex was used for a fixed Claude chat")
	}
}

func TestRouteRecoveryTellsTheNextHarnessAboutUncertainEffects(t *testing.T) {
	h := newHandoffChat(t)
	h.convs.engine = startedThenFailed{h.engine}
	h.use(claudeHome)
	h.say("List three trains")
	// Claude's run fails after it began to answer, as when the connection drops after a send.
	h.engine.fail["home"] = &enginebridge.Error{Code: driver.Unavailable, Message: "connection lost"}
	h.say("Send the itinerary to Anna")
	codex := h.session("codex")
	if codex == nil || !strings.Contains(codex.inputs[0], "check whether it already happened") {
		t.Fatalf("Codex was not told to check first: %v", codex)
	}
}

// startedThenFailed streams a word from each run before its end, so that a failure
// comes after the turn has begun.
type startedThenFailed struct{ *scriptedCLIs }

func (e startedThenFailed) CreateAs(ctx context.Context, id string, o enginebridge.SessionOptions) (enginebridge.Session, error) {
	s, err := e.scriptedCLIs.CreateAs(ctx, id, o)
	return startedSession{s.(*scriptedCLI)}, err
}

func (e startedThenFailed) Resume(ctx context.Context, ref enginebridge.SessionRef) (enginebridge.Session, error) {
	s, err := e.scriptedCLIs.Resume(ctx, ref)
	if err != nil {
		return nil, err
	}
	return startedSession{s.(*scriptedCLI)}, nil
}

type startedSession struct{ *scriptedCLI }

func (s startedSession) Subscribe(context.Context, enginebridge.RunRef) (enginebridge.Subscription, error) {
	events := make(chan enginebridge.LiveEvent, 1)
	events <- enginebridge.LiveEvent{Type: "text.delta", Text: "Sending…"}
	close(events)
	return enginebridge.Subscription{Events: events, Cancel: func() {}}, nil
}
