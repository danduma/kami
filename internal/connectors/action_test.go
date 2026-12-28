package connectors

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"kami/harness/agent"
	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

// chatty plugs a plugin whose program is written here, and connects an account of it.
func chatty(t *testing.T, d *deskFixture, digest string) {
	t.Helper()
	description, err := accounts.ReadDescription([]byte(`{"kami":1,"id":"chatty","name":"Chatty","version":"1","publisher":"You","about":"Messages","local":true,
		"fields":[{"id":"site","label":"Server"},{"id":"token","label":"Token","secret":true}],
		"actions":[
			{"id":"people","name":"Find people","about":"Finds people","reads":true},
			{"id":"send","name":"Send a message","about":"Sends a message","input":{"type":"object","additionalProperties":false,"required":["chat","text"],"properties":{"chat":{"type":"string"},"text":{"type":"string"},"at":{"type":"string"}}},
			 "shows":[{"field":"text","label":"Text"}],"message":{"to":"chat","text":"text"}},
			{"id":"water","name":"Water the beds","about":"Waters","repeats":true},
			{"id":"clear","name":"Clear the beds","about":"Clears","repeats":true},
			{"id":"mute","name":"Mute a chat","about":"Mutes a chat","undo":true}]}`))
	if err != nil {
		t.Fatal(err)
	}
	service := description.Service(func(ctx context.Context, job accounts.Job, answer func(context.Context, string, json.RawMessage) (any, error)) (json.RawMessage, error) {
		if job.Do == "profile" {
			return json.RawMessage(`{"name":"Marlo"}`), nil
		}
		in := job.Input.(map[string]any)
		ask := func(call string, value any) error {
			raw, _ := json.Marshal(value)
			_, err := answer(ctx, call, raw)
			return err
		}
		if in["action"] == "people" {
			return json.RawMessage(`["Ana"]`), ask("fetch", map[string]any{"url": "/people"})
		}
		if in["action"] == "water" {
			return nil, ask("fetch", map[string]any{"url": "/water", "method": "POST"})
		}
		if in["action"] == "clear" {
			return nil, ask("fetch", map[string]any{"url": "/beds", "method": "DELETE"})
		}
		if err := ask("show", map[string]any{"label": "To", "value": "Ana Ruiz"}); err != nil {
			return nil, err
		}
		if err := ask("fetch", map[string]any{"url": "/send", "method": "POST", "json": in["input"]}); err != nil {
			return nil, err
		}
		return json.RawMessage(`{"sent":true}`), nil
	})
	service.Plugin.Own, service.Plugin.Digest = true, digest
	if err := accounts.Plug(service); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { accounts.Unplug("chatty") })
}

func action(t *testing.T, d *deskFixture, scope Scope, input string) (string, error) {
	t.Helper()
	for _, tool := range d.Tools(scope) {
		if tool.Spec().Name == "connected_action" {
			if err := tool.Validate(json.RawMessage(input)); err != nil {
				return "", err
			}
			return tool.Execute(t.Context(), json.RawMessage(input))
		}
	}
	t.Fatal("there is no tool for actions")
	return "", nil
}

var _ agent.Tool = actionTool{}

func TestAnActionWaitsAndCanBeEdited(t *testing.T) {
	d := newDesk(t)
	chatty(t, d, "one")
	ask := Ask
	if _, err := d.Add(t.Context(), Input{Service: "chatty", Values: map[string]string{"site": "not a server/", "token": "k"}, Access: &ask}); err == nil {
		t.Fatal("took any text as a server")
	}
	c, err := d.Add(t.Context(), Input{Service: "chatty", Values: map[string]string{"site": "http://192.168.1.20:8069/web", "token": "k"}, Access: &ask})
	if err != nil || c.Values["site"] != "http://192.168.1.20:8069" {
		t.Fatal(c.Values, err)
	}
	scope := mine("main")
	if out, err := action(t, d, scope, `{"connection":"chatty","action":"people","input":{}}`); err != nil || out != `["Ana"]` {
		t.Fatal(out, err)
	}
	if out, err := action(t, d, scope, `{"connection":"chatty","action":"mute","input":{}}`); err != nil || out != `{"sent":true}` || len(d.changes) != 1 {
		t.Fatal(out, err, d.changes)
	}
	if _, err := action(t, d, scope, `{"connection":"chatty","action":"send","input":{"chat":"7"}}`); err == nil || !strings.Contains(err.Error(), "needs text") {
		t.Fatal(err)
	}
	const send = `{"connection":"chatty","action":"send","input":{"chat":"7","text":"At 9?"},"reason":"They asked"}`
	out, err := action(t, d, scope, send)
	if err != nil || out != approvals.WaitText || len(d.changes) != 1 {
		t.Fatal(out, err, d.changes)
	}
	waiting := func() approvals.Request {
		t.Helper()
		list, err := d.approvals.WaitingIn("main")
		if err != nil || len(list) != 1 {
			t.Fatalf("%+v %v", list, err)
		}
		return list[0]
	}
	r := waiting()
	if !strings.HasPrefix(r.Title, "Send a message in Chatty") || !strings.Contains(r.Detail, "Text: At 9?") || !strings.Contains(r.Detail, "To: Ana Ruiz") || !strings.Contains(r.Detail, "POST http://192.168.1.20:8069/send") {
		t.Fatalf("%+v", r.Card)
	}
	draft, ok := WaitingDraft(r)
	if !ok || draft.To != "Ana Ruiz" || draft.Body != "At 9?" {
		t.Fatalf("%+v %v", draft, ok)
	}
	if _, err := d.approvals.AnswerEdited(r.ID, r.Hash, cards.DraftText{To: draft.To, Body: "At 10?"}); err != nil {
		t.Fatal(err)
	}
	d.reported(t, approvals.Done)
	if last := d.changes[len(d.changes)-1]; last != `POST /send {"chat":"7","text":"At 10?"}` {
		t.Fatal(last)
	}

	// A message with something that a draft does not show stays an ordinary card.
	if _, err := action(t, d, scope, `{"connection":"chatty","action":"send","input":{"chat":"7","text":"Hi","at":"noon"}}`); err != nil {
		t.Fatal(err)
	}
	r = waiting()
	if _, ok := WaitingDraft(r); ok || !strings.Contains(r.Detail, "at: noon") {
		t.Fatalf("%+v", r.Card)
	}
	// Another program than the one the card was made with does nothing.
	chatty(t, d, "two")
	before := len(d.changes)
	if _, err := d.approvals.Answer(r.ID, r.Hash, true); err != nil {
		t.Fatal(err)
	}
	d.reported(t, approvals.Failed)
	if len(d.changes) != before {
		t.Fatal(d.changes)
	}
	// In a session that may change nothing, an action that reads still works.
	only := mine("group")
	only.All, only.Connections, only.ReadOnly = false, []string{"chatty"}, true
	if _, err := action(t, d, only, send); err == nil || !strings.Contains(err.Error(), "only look things up") {
		t.Fatal(err)
	}
	if err := d.Uninstall(t.Context(), "chatty"); err != nil {
		t.Fatal(err)
	}
}
