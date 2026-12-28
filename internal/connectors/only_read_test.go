package connectors

import (
	"encoding/json"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/mcpclient"
	"kami/thirdparty/accounts"
)

const addLabel = `{"connection":"todoist","method":"POST","url":"https://api.todoist.com/api/v1/tasks/1","body":{"labels":["home"]}}`

func onlyRead(t *testing.T) *deskFixture {
	t.Helper()
	d, read := newDesk(t), ReadOnly
	if _, err := d.Update(t.Context(), "todoist", Input{Access: &read}); err != nil {
		t.Fatal(err)
	}
	return d
}

// What the owner allows is done: no later check stops it.
func TestAnAccountThatIsOnlyReadAsksForEveryChange(t *testing.T) {
	d := onlyRead(t)
	worker, reader := mine("main"), mine("main")
	worker.Unattended = true
	reader.Unattended, reader.ReadOnly = true, true // An agent for a chat that may only read files.
	for i, scope := range []Scope{mine("main"), worker, reader} {
		for j, args := range []string{addLabel, deleteTask} { // Also what can be undone.
			r := d.ask(t, scope, args)
			d.allow(t, r)
			d.reported(t, approvals.Done)
			if n := len(d.sent()); n != 2*i+j+1 {
				t.Fatal(n, d.sent())
			}
		}
	}
	r := d.ask(t, mine("main"), addLabel)
	if _, err := d.approvals.Answer(r.ID, r.Hash, false); err != nil {
		t.Fatal(err)
	}
	if d.reported(t, approvals.Refused); len(d.sent()) != 6 {
		t.Fatal("a refused change was made", d.sent())
	}
}

func TestAnAgentOfAReadOnlyChatAsksAlsoWhereChangesAreAllowed(t *testing.T) {
	d, write := newDesk(t), Write
	if _, err := d.Update(t.Context(), "todoist", Input{Access: &write}); err != nil {
		t.Fatal(err)
	}
	scope := mine("main")
	scope.ReadOnly = true
	d.ask(t, scope, addLabel)
}

// Nobody can be asked without a chat, and other people cannot ask at all.
func TestOnlyTheOwnersWorkAsksForAnAccountThatIsOnlyRead(t *testing.T) {
	d := onlyRead(t)
	group, app := mine("group"), mine("app")
	group.All, group.Connections, group.ReadOnly = false, []string{"todoist"}, true
	app.MarketApp = true
	for name, scope := range map[string]Scope{"a group": group, "an app from the market": app, "no chat": {All: true, Unattended: true}, "a reader without a chat": {All: true, ReadOnly: true, Unattended: true}} {
		if out, err := d.call(t, scope, addLabel); err == nil {
			t.Error(name, out)
		}
	}
	if list, err := d.approvals.Waiting(); err != nil || len(list) != 0 || len(d.sent()) != 0 {
		t.Fatal(list, err, d.sent())
	}
	// Whoever may decide on changes there does not decide in an account that is only read.
	group.Changes, group.Origin.Shared = map[string]bool{"todoist": true}, &approvals.Shared{Channel: "group", Place: "Team", Sender: "7", Person: "Bob"}
	if _, err := d.call(t, group, addLabel); err != nil {
		t.Fatal(err)
	}
	if r := d.waiting(t); r.Shared == nil || !r.Shared.OwnerDecides {
		t.Fatalf("%+v", r)
	}
}

func TestAScheduledTaskIsNeverAllowedAlwaysWhereOnlyReadingIs(t *testing.T) {
	d := onlyRead(t)
	held, _ := json.Marshal(heldAction{Account: "me@example.com", Action: "water", Repeats: "Water"})
	r := approvals.Request{Draft: approvals.Draft{Kind: actionKind, Origin: approvals.Origin{Connection: "todoist"}, Card: approvals.Card{Payload: held}}}
	if _, ok := d.lasting(r); ok {
		t.Fatal("it could be allowed always")
	}
	ask := Ask
	if _, err := d.Update(t.Context(), "todoist", Input{Access: &ask}); err != nil {
		t.Fatal(err)
	}
	if _, ok := d.lasting(r); !ok {
		t.Fatal("it can no longer be allowed always")
	}
}

func TestToolsOfAServiceAskWhereOnlyReadingIsAllowed(t *testing.T) {
	d := newDesk(t)
	if _, err := d.Add(t.Context(), Input{Service: "notion", Method: SignIn}); err != nil {
		t.Fatal(err)
	}
	err := d.Guard(mine("main"))(t.Context(), "notion", mcpclient.ToolDefinition{RawName: "create_page"}, json.RawMessage(`{}`))
	if held, ok := err.(interface{ ToolResult() string }); !ok || held.ToolResult() != approvals.WaitText {
		t.Fatal(err)
	}
	d.allow(t, d.waiting(t))
	d.reported(t, approvals.Done)
	if len(d.tools) != 1 {
		t.Fatal(d.tools)
	}
}

// The owner is not asked for a change that the sign-in cannot make.
func TestASignInThatCanOnlyReadIsSaidAtOnce(t *testing.T) {
	d := newDesk(t)
	for _, write := range []bool{false, true} {
		id := map[bool]string{false: "reads", true: "writes"}[write]
		c := Connection{ID: id, Service: "spotify", Method: App, Name: "Spotify", Access: ReadOnly, Index: []string{}}
		if err := d.store.add(c); err != nil {
			t.Fatal(err)
		}
		if err := d.keepSession(t.Context(), id, &accounts.Grant{Access: "a", Refresh: "r", Write: write}); err != nil {
			t.Fatal(err)
		}
		ask, err := d.permit(c, mine("main"), false)
		if write && (!ask || err != nil) || !write && (err == nil || !strings.Contains(err.Error(), "sign in there again")) {
			t.Error(write, ask, err)
		}
	}
}
