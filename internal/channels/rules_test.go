package channels

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kami/enginebridge"
	"kami/internal/approvals"
)

var (
	ann    = Person{ID: "3", Name: "Ann"}
	bobDM  = Chat{ID: "2", Private: true}
	annDM  = Chat{ID: "3", Private: true}
	books  = Account{ID: "books", Name: "QuickBooks", Account: "acme"}
	drive  = Account{ID: "drive", Name: "Drive", Account: "acme"}
	origin = approvals.Origin{Chat: "main"}
)

// ruleFixture is a business whose changes are recorded instead of made.
type ruleFixture struct {
	*fixture
	desk     *approvals.Service
	accounts atomic.Pointer[[]Account]
	business atomic.Bool
	made     chan string
	told     chan bool // whether a person was shown each new shared request
}

func newRuleFixture(t *testing.T) *ruleFixture {
	t.Helper()
	f := &ruleFixture{fixture: newFixture(t), made: make(chan string, 20), told: make(chan bool, 20)}
	f.business.Store(true)
	f.accounts.Store(&[]Account{books, drive})
	f.service.Close()
	var err error
	f.desk, err = approvals.Open(approvals.Options{Path: filepath.Join(t.TempDir(), "approvals.sqlite"),
		Report: func(_ context.Context, r approvals.Request) error {
			if r.Shared == nil {
				return nil
			}
			return f.service.Outcome(r, r.Title+" is "+r.State, r.AnsweredBy == approvals.ByWithdrawal)
		},
		Changed: func(r approvals.Request, added bool) {
			if added && r.Shared != nil {
				asked, err := f.service.AskPerson(r)
				if err != nil {
					t.Error(err)
				}
				f.told <- asked
			}
		}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.desk.Close(context.Background()) })
	f.desk.Register("test.change", func(_ context.Context, r approvals.Request) (string, error) { f.made <- r.Title; return "", nil })
	f.options.Approvals, f.options.Business = f.desk, f.business.Load
	f.options.Accounts = func() ([]Account, error) { return *f.accounts.Load(), nil }
	f.options.Origin = func() approvals.Origin { return origin }
	f.start()
	if err := f.desk.Start(); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *ruleFixture) owner(args string) (string, error) {
	return f.service.HeldOwnerTools(origin, false)[0].Execute(f.Context(), []byte(args))
}

// allow answers the only request of a kind as the owner.
func (f *ruleFixture) allow(kind string) approvals.Request {
	f.Helper()
	list, err := f.desk.Waiting()
	if err != nil {
		f.Fatal(err)
	}
	list = slices.DeleteFunc(list, func(r approvals.Request) bool { return r.Kind != kind })
	if len(list) != 1 {
		f.Fatalf("%d requests of kind %s: %+v", len(list), kind, list)
	}
	if _, err := f.desk.Answer(list[0].ID, list[0].Hash, true); err != nil {
		f.Fatal(err)
	}
	f.eventually("the change", func() bool { r, _ := f.desk.Get(list[0].ID); return r.State == approvals.Done })
	return list[0]
}

// rule makes a rule for Bob, who has written in the group.
func (f *ruleFixture) rule(decides bool, more string) Rule {
	f.Helper()
	args, _ := json.Marshal(map[string]any{"action": "propose_rule", "person": "Bob", "sentence": "Bob can fully control accounting", "people": []string{f.id + "/2"}, "accounts": []string{"books"}, "decides": decides})
	if out, err := f.owner(strings.TrimSuffix(string(args), "}") + more + "}"); err != nil || out != approvals.WaitText {
		f.Fatal(out, err)
	}
	f.allow(ruleKind)
	rules, err := f.service.Rules()
	if err != nil || len(rules) == 0 {
		f.Fatal(rules, err)
	}
	return rules[len(rules)-1]
}

// change does what the Host does when the agent makes a change that cannot be undone.
func (f *ruleFixture) change(ch Channel, account string) string {
	rights, err := f.service.Rights(ch.ID)
	if err != nil {
		return err.Error()
	}
	decides, may := rights.Changes[account]
	if !may {
		return "refused"
	}
	from := rights.Origin(origin)
	shared := *from.Shared
	shared.OwnerDecides = !decides
	from.Shared, from.Connection = &shared, account
	r, err := f.desk.Create(approvals.Draft{Kind: "test.change", Origin: from, Card: approvals.Card{Title: "Pay the printer", Detail: "POST /payments 120"}})
	if err != nil {
		return err.Error()
	}
	return r.WaitText()
}

// pays makes the agent pay when a person writes "pay", and repeat what it got.
func (f *ruleFixture) pays() {
	f.agent.mu.Lock()
	defer f.agent.mu.Unlock()
	f.agent.answer = func(ch Channel, _ string, in enginebridge.Input) string {
		if o := in.Observations[len(in.Observations)-1]; o.Author.Role != roleHost && strings.Contains(last(in), "pay") {
			return "result: " + f.change(ch, "books")
		}
		return "echo " + last(in)
	}
}

func (f *ruleFixture) grant(ch Channel, connectors ...string) {
	f.Helper()
	if _, err := f.service.UpdateChannel(ch.ID, ChannelInput{Grants: &Grants{Memory: true, Connectors: connectors}}); err != nil {
		f.Fatal(err)
	}
}

func (f *ruleFixture) button(chat string) (Outgoing, string) {
	f.Helper()
	var out Outgoing
	var id string
	f.eventually("a button in "+chat, func() bool {
		for i, m := range f.chat.messages() {
			if m.Chat == chat && slices.Equal(m.Choices, decision) {
				out, id = m, "sent-"+itoa(i+1)
			}
		}
		if id == "" {
			return false
		}
		asked, _, err := f.service.store.question(f.channel(chat).ID, id)
		return err == nil && asked != nil
	})
	return out, id
}

func (f *ruleFixture) nothingMade(why string) {
	f.Helper()
	select {
	case what := <-f.made:
		f.Fatalf("%s: %s was made", why, what)
	case <-time.After(30 * time.Millisecond):
	}
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func TestBobAsksInAGroupAndOnlyHisButtonAllowsIt(t *testing.T) {
	f := newRuleFixture(t)
	f.activate()
	f.pays()
	group := f.channel("-5")
	f.grant(group, "books", "drive")
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami pay the printer", ToMe: true})
	f.expect("-5", "result: refused")
	f.idle("-5")

	r := f.rule(true, "")
	if r.Sentence != "Bob can fully control accounting" || len(r.Members) != 1 || r.Members[0].Sender != "2" {
		t.Fatalf("%+v", r)
	}
	f.chat.write(t, Incoming{ID: "2", Chat: team, Thread: "7", From: bob, Text: "@kami pay the printer now", ToMe: true})
	f.expect("-5", "result: Waiting for Bob")
	if !<-f.told {
		t.Error("the owner would have been told instead of Bob")
	}
	sent, id := f.button("-5")
	if !strings.Contains(sent.Text, "POST /payments 120") || !strings.Contains(sent.Text, "Only Bob can press") || sent.Thread != "7" {
		t.Errorf("%+v", sent)
	}
	if told := f.agent.told(); !strings.Contains(told[len(told)-1], `said: "Bob can fully control accounting"`) {
		t.Error(told[len(told)-1])
	}
	f.idle("-5")
	yes := 0
	for i, who := range []Person{ann, ada, {ID: "2", Name: "Bob", Bot: true}} {
		f.chat.write(t, Incoming{ID: "press-" + itoa(i), Chat: team, From: who, ReplyTo: id, Choice: &yes})
	}
	// What is typed never counts, not even as a reply to the question.
	f.chat.write(t, Incoming{ID: "3", Chat: team, Thread: "7", From: bob, Text: "Approve", ReplyTo: id, ToMe: true})
	f.nothingMade("nobody pressed who may")
	f.idle("-5")
	f.chat.write(t, Incoming{ID: "press-bob", Chat: team, From: bob, ReplyTo: id, Choice: &yes})
	select {
	case <-f.made:
	case <-time.After(20 * time.Second):
		t.Fatal("Bob's approval did nothing")
	}
	f.expect("-5", "Pay the printer is done")
	list, _ := f.desk.Waiting()
	if len(list) != 0 {
		t.Error(list)
	}
	f.chat.write(t, Incoming{ID: "press-again", Chat: team, From: bob, ReplyTo: id, Choice: &yes})
	f.nothingMade("pressed twice")
	for _, m := range f.agent.seen() {
		if o := m.Observations[len(m.Observations)-1]; o.Author.Role == roleHost && o.Author.Label != "Kami" {
			t.Errorf("%+v", o.Author)
		}
	}
}

func TestBobsPrivateChatOpensWithHisRuleAndClosesWithIt(t *testing.T) {
	f := newRuleFixture(t)
	f.activate()
	f.pays()
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	f.chat.write(t, Incoming{ID: "2", Chat: bobDM, From: bob, Text: "hello"})
	f.expect("2", "I only talk privately with my owner")
	r := f.rule(true, "")
	f.chat.write(t, Incoming{ID: "3", Chat: bobDM, From: bob, Text: "hello again"})
	f.expect("2", "echo [addressed to you] hello again")
	f.idle("2")
	private := f.channel("2")
	if wide, err := f.service.Channel(private.ID); err != nil || !slices.Equal(wide.Grants.Connectors, []string{"books"}) || len(private.Grants.Connectors) != 0 {
		t.Fatal(wide.Grants, private.Grants, err)
	}
	// Another account behind the same ID is not the one the owner meant.
	f.accounts.Store(&[]Account{{ID: "books", Name: "QuickBooks", Account: "someone else"}})
	if wide, _ := f.service.Channel(private.ID); len(wide.Grants.Connectors) != 0 {
		t.Error("the rule opened another account")
	}
	f.accounts.Store(&[]Account{books, drive})

	// Asked in the group, the button is in the private chat, and the outcome in the group.
	f.grant(f.channel("-5"), "books")
	f.chat.write(t, Incoming{ID: "4", Chat: team, From: bob, Text: "@kami pay the printer", ToMe: true})
	sent, id := f.button("2")
	if !strings.Contains(sent.Text, `You asked for it in "Support"`) {
		t.Error(sent.Text)
	}
	f.idle("-5")

	// The rule ends while the change waits. It is the owner's then.
	sessions := func() int { f.agent.mu.Lock(); defer f.agent.mu.Unlock(); return f.agent.sessions }
	before := sessions()
	out, err := f.owner(`{"action":"end_rule","rule":"` + r.ID + `"}`)
	if err != nil || !strings.Contains(out, "under the bell: 1") {
		t.Fatal(out, err)
	}
	yes := 0
	f.chat.write(t, Incoming{ID: "press", Chat: bobDM, From: bob, ReplyTo: id, Choice: &yes})
	f.expect("2", "waits for the account owner now")
	f.nothingMade("the rule had ended")
	f.allow("test.change")
	<-f.made
	f.expect("-5", "Pay the printer is done")
	guests := true
	if _, err := f.service.UpdateConnection(t.Context(), f.id, ConnectionInput{Guests: &guests}); err != nil {
		t.Fatal(err)
	}
	f.idle("-5")
	f.chat.write(t, Incoming{ID: "5", Chat: bobDM, From: bob, Text: "what is in the books?"})
	f.expect("2", "what is in the books?")
	if sessions() == before {
		t.Error("what Bob's agent had read stayed in its session")
	}
}

func TestWhoeverAsksWithOthersHasNoRights(t *testing.T) {
	f := newRuleFixture(t)
	ch := f.activate()
	f.grant(ch, "books", "drive")
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	f.rule(true, "")
	rights := func(run *run) Rights {
		t.Helper()
		if _, err := f.service.store.updateChannel(ch.ID, func(_ *sql.Tx, c *Channel) error { c.run = run; return nil }); err != nil {
			t.Fatal(err)
		}
		out, err := f.service.Rights(ch.ID)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	f.idle("-5")
	if r := rights(&run{For: &asker{ID: "2", Name: "Bob"}}); len(r.Changes) != 1 || !r.Changes["books"] {
		t.Errorf("Bob: %+v", r)
	}
	if r := rights(&run{For: &asker{ID: "2", Name: "Bob"}, ToOwner: true}); !r.HoldAll || r.Changes["books"] {
		t.Errorf("left to the owner: %+v", r)
	}
	if r := rights(&run{For: &asker{ID: "3", Name: "Ann"}}); len(r.Changes) != 0 {
		t.Errorf("Ann: %+v", r)
	}
	if r := rights(&run{}); r.Shared != nil || len(r.Changes) != 0 {
		t.Errorf("several people: %+v", r)
	}
	if r := rights(&run{For: &asker{ID: "1", Name: "Ada", Owner: true}}); len(r.Changes) != 2 || r.Changes["books"] || !r.Shared.Owner {
		t.Errorf("the owner: %+v", r)
	}
	f.business.Store(false)
	if r := rights(&run{For: &asker{ID: "1", Name: "Ada", Owner: true}}); r.Shared != nil {
		t.Errorf("a personal account: %+v", r)
	}
	rights(nil)
	f.eventually("a quiet group", func() bool { return f.channel("-5").run == nil })
	f.business.Store(true)

	// The same through messages that arrive together.
	f.pays()
	f.agent.mu.Lock()
	f.agent.hold = true
	f.agent.mu.Unlock()
	f.chat.write(t, Incoming{ID: "2", Chat: team, From: bob, Text: "@kami wait", ToMe: true})
	f.eventually("a running turn", func() bool { return f.channel("-5").run != nil })
	f.chat.write(t, Incoming{ID: "3", Chat: team, From: bob, Text: "@kami the printer", ToMe: true})
	f.chat.write(t, Incoming{ID: "4", Chat: team, From: ann, Text: "@kami pay it", ToMe: true})
	f.agent.mu.Lock()
	f.agent.hold = false
	f.agent.mu.Unlock()
	f.expect("-5", "result: refused")
}

func TestAnnsRequestGoesToBobAndHisAnswerComesBack(t *testing.T) {
	f := newRuleFixture(t)
	f.activate()
	f.grant(f.channel("-5"))
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	r := f.rule(true, "")
	f.agent.mu.Lock()
	f.agent.answer = func(ch Channel, _ string, in enginebridge.Input) string {
		tool, text := f.service.ChannelTools(ch.ID)[0], last(in)
		args := ""
		switch {
		case strings.Contains(text, "invoice"):
			args = `{"action":"pass_on","to":"` + r.ID + `","text":"Pay invoice 12"}`
		case strings.Contains(text, "tell her"):
			waiting, _ := f.service.waitingFor(ch.ID)
			args = `{"action":"answer_request","request":"` + waiting[0].ID + `","text":"Bob will pay it on Friday."}`
		default:
			return "echo " + text
		}
		out, err := tool.Execute(context.Background(), []byte(args))
		if err != nil {
			return "failed: " + err.Error()
		}
		return "tool: " + out
	}
	f.agent.mu.Unlock()
	f.chat.write(t, Incoming{ID: "2", Chat: team, From: ann, Text: "@kami please pay invoice 12", ToMe: true})
	f.expect("-5", "failed: Bob has no private chat with you yet")
	f.chat.write(t, Incoming{ID: "3", Chat: bobDM, From: bob, Text: "hello"})
	f.expect("2", "echo")
	f.chat.write(t, Incoming{ID: "4", Chat: team, From: ann, Text: "@kami please pay invoice 12", ToMe: true})
	f.expect("-5", "tool: Bob was asked privately")
	f.expect("2", `From Ann (telegram 3) in "Support": Pay invoice 12`)
	f.idle("2")
	f.chat.write(t, Incoming{ID: "5", Chat: bobDM, From: bob, Text: "tell her on Friday"})
	f.expect("2", "tool: Posted where it was asked.")
	if out := f.expect("-5", "Bob will pay it on Friday."); out.ReplyTo != "4" {
		t.Errorf("%+v", out)
	}
	if told := f.agent.told(); !strings.Contains(strings.Join(told, ""), `"Pay invoice 12"`) {
		t.Error("Bob's agent did not know what waited")
	}
	if left, _ := f.service.waitingFor(f.channel("2").ID); len(left) != 0 {
		t.Error(left)
	}
}

func TestARuleWaitsForSomebodyWhoHasNotWritten(t *testing.T) {
	f := newRuleFixture(t)
	f.pair()
	if _, err := f.owner(`{"action":"propose_rule","person":"Bob","sentence":"Bob can do accounting","accounts":["books"],"decides":false,"until":"2099-01-02"}`); err != nil {
		t.Fatal(err)
	}
	r := f.allow(ruleKind)
	for _, want := range []string{"Bob has not written to me yet", "QuickBooks (acme)", "What can't be undone waits for you", "Until the end of 2 January 2099", "not a lock"} {
		if !strings.Contains(r.Detail, want) {
			t.Errorf("the card lacks %q:\n%s", want, r.Detail)
		}
	}
	f.chat.write(t, Incoming{ID: "1", Chat: annDM, From: ann, Text: "hi"})
	f.expect("3", "I only talk privately with my owner")
	f.chat.write(t, Incoming{ID: "2", Chat: bobDM, From: bob, Text: "hi"})
	f.expect("2", "I've asked Ada's permission")
	f.chat.write(t, Incoming{ID: "3", Chat: bobDM, From: bob, Text: "hi?"})
	if opened, _ := f.service.opened(f.id, "2"); len(opened) != 0 {
		t.Error("the rule held before the owner had confirmed who Bob is")
	}
	if card := f.allow(personKind); !strings.Contains(card.Detail, "Bob on Telegram, account 2, wrote to me privately") {
		t.Error(card.Detail)
	}
	if opened, _ := f.service.opened(f.id, "2"); len(opened) != 1 || opened["books"] {
		t.Error(opened)
	}
	f.chat.write(t, Incoming{ID: "4", Chat: bobDM, From: bob, Text: "and now?"})
	f.expect("2", "and now?")
}

func TestRulesAreRefusedWhereTheyDoNotBelong(t *testing.T) {
	f := newRuleFixture(t)
	f.activate()
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	const propose = `{"action":"propose_rule","person":"Bob","sentence":"Bob can do it","decides":false`
	for _, args := range []string{propose + `,"people":["` + f.id + `/99"]}`, propose + `,"accounts":["nowhere"]}`, propose + `,"until":"2001-01-01"}`, propose + `,"rule":"none"}`,
		`{"action":"propose_rule","person":"Bob","sentence":"Bob decides","decides":true}`} {
		if _, err := f.owner(args); err == nil {
			t.Errorf("accepted %s", args)
		}
	}
	if _, err := f.service.HeldOwnerTools(origin, true)[0].Execute(t.Context(), []byte(propose+"}")); err == nil {
		t.Error("background work proposed a rule")
	}
	r := f.rule(false, "")
	// The newest rule about an account counts, and a replaced one is gone.
	f.rule(true, "")
	if opened, _ := f.service.opened(f.id, "2"); !opened["books"] {
		t.Error("the newer rule does not count")
	}
	f.rule(false, `,"rule":"`+r.ID+`"`)
	if rules, _ := f.service.Rules(); len(rules) != 2 {
		t.Error(rules)
	}
	if out, err := f.owner(`{"action":"list"}`); err != nil || !strings.Contains(out, `"places":["Support"]`) || !strings.Contains(out, `"id":"books"`) {
		t.Error(out, err)
	}
	f.business.Store(false)
	if _, err := f.owner(propose + "}"); err == nil {
		t.Error("a personal account got a rule")
	}
	if rules, _ := f.service.Rules(); len(rules) != 0 {
		t.Error("rules hold in a personal account")
	}
	if spec := string(f.service.OwnerTools(false)[0].Spec().Parameters); strings.Contains(spec, "propose_rule") {
		t.Error("a personal account is offered rules")
	}
	f.business.Store(true)
	for want, raw := range map[string]json.RawMessage{"propose_rule": f.service.OwnerTools(false)[0].Spec().Parameters, "pass_on": f.service.ChannelTools("x")[0].Spec().Parameters} {
		if !json.Valid(raw) || !strings.Contains(string(raw), want) {
			t.Error(string(raw))
		}
	}
	if err := f.service.RemoveConnection(t.Context(), f.id); err != nil {
		t.Fatal(err)
	}
	if rules, _ := f.service.Rules(); len(rules) != 0 {
		t.Error("a rule outlived the bot", rules)
	}
}

func TestOnlyAChangeThatWasMadeLetsTheWorkGoOn(t *testing.T) {
	f := newRuleFixture(t)
	ch := f.activate()
	f.grant(ch, "books")
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	f.rule(true, "")
	f.agent.mu.Lock()
	f.agent.answer = func(ch Channel, _ string, in enginebridge.Input) string {
		rights, _ := f.service.Rights(ch.ID)
		return last(in) + " with rights: " + itoa(len(rights.Changes))
	}
	f.agent.mu.Unlock()
	for state, want := range map[string]string{approvals.Refused: "0", approvals.Failed: "0", approvals.Done: "1"} {
		r := approvals.Request{ID: state, State: state, Draft: approvals.Draft{Origin: approvals.Origin{Shared: &approvals.Shared{Channel: ch.ID, Sender: "2", Person: "Bob"}}}}
		for range 2 { // It can be reported again after a restart.
			if err := f.service.Outcome(r, "it is "+state, false); err != nil {
				t.Fatal(err)
			}
		}
		f.expect("-5", "it is "+state+" with rights: "+want)
		f.idle("-5")
	}
	if n := f.count("-5"); n != 4 {
		t.Errorf("%d messages: an outcome was told twice", n)
	}
}

// An area of the business is opened like an account. An invoice of it goes out by the owner's
// mail, which is not open to Bob, and his button counts all the same as long as his rule holds.
func TestAnAreaOfTheBusinessIsOpenedLikeAnAccount(t *testing.T) {
	f := newRuleFixture(t)
	invoices := Account{ID: "area:invoices", Name: "Invoices", Account: "Tinta"}
	f.accounts.Store(&[]Account{books, invoices})
	f.activate()
	f.agent.mu.Lock()
	f.agent.answer = func(ch Channel, _ string, in enginebridge.Input) string {
		if o := in.Observations[len(in.Observations)-1]; o.Author.Role == roleHost || !strings.Contains(last(in), "send") {
			return "echo " + last(in)
		}
		rights, err := f.service.Rights(ch.ID)
		if err != nil {
			return err.Error()
		}
		decides, may := rights.Changes[invoices.ID]
		if !may {
			return "refused"
		}
		from := rights.Origin(origin)
		shared := *from.Shared
		shared.Area, shared.OwnerDecides = invoices.ID, !decides
		from.Shared, from.Connection = &shared, "google"
		r, err := f.desk.Create(approvals.Draft{Kind: "test.change", Origin: from, Card: approvals.Card{Title: "Send the invoice", Detail: "To: Korn"}})
		if err != nil {
			return err.Error()
		}
		return r.WaitText()
	}
	f.agent.mu.Unlock()
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "hi")
	args, _ := json.Marshal(map[string]any{"action": "propose_rule", "person": "Bob", "sentence": "Bob does the invoices", "people": []string{f.id + "/2"}, "accounts": []string{invoices.ID}, "decides": true})
	if out, err := f.owner(string(args)); err != nil || out != approvals.WaitText {
		t.Fatal(out, err)
	}
	f.allow(ruleKind)
	// The business gets another name. It is the same area.
	invoices.Account = "Tinta and Sons"
	f.accounts.Store(&[]Account{books, invoices})
	f.chat.write(t, Incoming{ID: "2", Chat: bobDM, From: bob, Text: "send it"})
	f.expect("2", "Waiting for Bob")
	_, id := f.button("2")
	yes := 0
	f.chat.write(t, Incoming{ID: "press", Chat: bobDM, From: bob, ReplyTo: id, Choice: &yes})
	if made := <-f.made; made != "Send the invoice" {
		t.Fatal(made)
	}
	f.idle("2")
	// In the group nobody opened it, so it stays closed there, also for Bob.
	f.chat.write(t, Incoming{ID: "3", Chat: team, From: bob, Text: "@kami send it", ToMe: true})
	f.expect("-5", "refused")
	// The owner stops the area.
	f.accounts.Store(&[]Account{books})
	if wide, err := f.service.Channel(f.channel("2").ID); err != nil || len(wide.Grants.Connectors) != 0 {
		t.Fatal(wide.Grants, err)
	}
	f.accounts.Store(&[]Account{books, invoices})
	view, err := f.service.Overview()
	if err != nil || len(view.Areas) != 1 || view.Areas[0] != invoices {
		t.Fatal(view.Areas, err)
	}
	if text := granted(Grants{Connectors: []string{invoices.ID, "books"}}, true); !strings.Contains(text, "the area invoices of the business") || !strings.Contains(text, "the connected account books") {
		t.Fatal(text)
	}
}
