package host

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/internal/approvals"
	"kami/internal/authorization"
	"kami/internal/channels"
	"kami/internal/connectors"
	"kami/internal/credentials"
	"kami/internal/mcpclient"
)

// ruleSession lets the test act as the agent of a channel's running turn.
type ruleSession struct {
	enginebridge.Session
	work func(asked string) string
	out  *atomic.Value // the engine keeps it for a session that is opened again
}

func (s *ruleSession) Ref() enginebridge.SessionRef {
	return enginebridge.SessionRef{Version: 1, EngineRef: "test", Handle: "s"}
}
func (s *ruleSession) Submit(_ context.Context, in enginebridge.Input) (enginebridge.RunRef, error) {
	s.out.Store(s.work(in.Observations[len(in.Observations)-1].Content[0].Text))
	return enginebridge.RunRef{Session: s.Ref(), Handle: "r" + time.Now().String()}, nil
}
func (s *ruleSession) Inspect(context.Context, enginebridge.RunRef) (enginebridge.RunState, error) {
	return enginebridge.RunState{Execution: "completed"}, nil
}
func (s *ruleSession) Result(context.Context, enginebridge.RunRef) (enginebridge.FinalOutput, error) {
	return enginebridge.FinalOutput{Content: []enginebridge.ContentBlock{{Type: "text", Text: s.out.Load().(string)}}}, nil
}

// A real connection that makes changes without asking, real approvals, and a group.
func TestATeamChangesAccountsOnlyThroughTheOwnersRules(t *testing.T) {
	root := t.TempDir()
	store, err := credentials.Open(filepath.Join(root, "credentials.yaml"), credentials.Options{})
	if err != nil {
		t.Fatal(err)
	}
	f := newDeskFixture(t, "ok")
	home := func() approvals.Origin { return approvals.Origin{Chat: f.chat} }
	desk, err := openApprovals(filepath.Join(root, "approvals.sqlite"), f.native, f.pages)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = desk.Close(context.Background()) })
	posted := make(chan string, 8)
	accounts, err := connectors.Open(t.Context(), connectors.Options{Path: filepath.Join(root, "connectors.sqlite"), Credentials: store, Authorization: authorization.New(store), Approvals: desk.Service, Transport: channelTestTransport(func(r *http.Request) string {
		if r.Method != "GET" {
			body, _ := io.ReadAll(r.Body)
			posted <- r.Method + " " + string(body)
		}
		return `{"login":"acme"}`
	})})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = accounts.Close() })
	write := connectors.Write
	if _, err := accounts.Add(t.Context(), connectors.Input{Service: "github", Values: map[string]string{"token": "pat"}, Access: &write, Index: &[]string{}}); err != nil {
		t.Fatal(err)
	}
	chat := &channelTestChat{in: make(chan channels.Incoming), out: map[string][]string{}}
	news := make(chan string, 8)
	var service *channels.Service
	var last atomic.Value
	service, err = channels.Open(t.Context(), channels.Options{
		Path: filepath.Join(root, "channels.sqlite"), Credentials: store, Approvals: desk.Service, Business: func() bool { return true }, Origin: home, Accounts: ruleAccounts(accounts.List),
		Open: func(_ context.Context, ch channels.Channel, _ *enginebridge.SessionRef, _ enginebridge.SessionContext) (enginebridge.Session, error) {
			return &ruleSession{out: &last, work: func(asked string) string {
				if !strings.HasSuffix(asked, "file it") {
					return "heard " + asked
				}
				scope, err := sharedScope(service, ch.ID, "", home)
				if err != nil {
					return err.Error()
				}
				tools := accounts.Tools(scope)
				i := slices.IndexFunc(tools, func(tool agent.Tool) bool { return tool.Spec().Name == "connected_api" })
				if i < 0 {
					return "no accounts"
				}
				out, err := tools[i].Execute(context.Background(), json.RawMessage(`{"connection":"github","method":"POST","url":"https://api.github.com/repos/o/r/issues","body":{"title":"Crash"},"reason":"Report it"}`))
				if err != nil {
					return "refused: " + err.Error()
				}
				return "answer: " + out
			}}, nil
		},
		Forget: func(context.Context, string) error { return nil }, ReadFile: readChannelFile, NotifyMain: func(context.Context, string, string) error { return nil },
		Adapter: func(string, map[string]string) (channels.Adapter, error) { return chat, nil },
		Poll:    5 * time.Millisecond, Retry: 5 * time.Millisecond, Settle: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.Close() })
	desk.channels, desk.notifyMain = service, func(_ context.Context, _, text string) error { news <- text; return nil }
	if err := service.Start(); err != nil {
		t.Fatal(err)
	}
	if err := desk.Start(); err != nil {
		t.Fatal(err)
	}
	connection, err := service.AddConnection(t.Context(), channels.ConnectionInput{Service: "telegram", Tokens: map[string]string{"bot": "123:token"}})
	if err != nil {
		t.Fatal(err)
	}
	id := 0
	say := func(chatID, text string, from channels.Person) {
		id++
		chat.in <- channels.Incoming{ID: string(rune('a' + id)), Chat: channels.Chat{ID: chatID, Name: chatID, Private: chatID == "dm"}, From: from, At: time.Now(), Text: text, ToMe: true}
	}
	owner, bob, ann := channels.Person{ID: "1", Name: "Olive"}, channels.Person{ID: "2", Name: "Bob"}, channels.Person{ID: "3", Name: "Ann"}
	say("dm", "/pair "+connection.PairCode, owner)
	chat.waitFor(t, "dm", "You're connected")
	say("group", "hello", bob)
	chat.waitFor(t, "dm", "I was added to")
	view, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	group := view.Channels[slices.IndexFunc(view.Channels, func(ch channels.Channel) bool { return ch.Chat == "group" })]
	instructions := "Help."
	if _, err := service.UpdateChannel(group.ID, channels.ChannelInput{Instructions: &instructions, Grants: &channels.Grants{Memory: true, Connectors: []string{"github"}}}); err != nil {
		t.Fatal(err)
	}
	waiting := func(n int) []approvals.Request {
		t.Helper()
		list, err := desk.Waiting()
		if err != nil || len(list) != n {
			t.Fatalf("%d wait, want %d: %+v %v", len(list), n, list, err)
		}
		return list
	}
	say("group", "file it", ann)
	chat.waitFor(t, "group", "refused: here you may only look things up")
	waiting(0)

	// The owner's own request in the group waits for the owner, although this connection
	// makes changes in the owner's chats without asking.
	say("group", "file it", owner)
	chat.waitFor(t, "group", "answer: "+approvals.WaitText)
	mine := waiting(1)[0]
	if !mine.Shared.Owner || !mine.Shared.OwnerDecides || mine.Chat != f.chat || mine.Title != "Make a change in GitHub (acme)?" {
		t.Errorf("%+v %+v", mine, mine.Shared)
	}
	if _, err := desk.AnswerByPerson(mine.ID, mine.Hash, true); err == nil {
		t.Error("somebody else could answer for the owner")
	}
	if _, err := desk.Answer(mine.ID, mine.Hash, false); err != nil {
		t.Fatal(err)
	}

	propose, _ := json.Marshal(map[string]any{"action": "propose_rule", "person": "Bob", "sentence": "Bob can fully control GitHub", "people": []string{connection.ID + "/2"}, "accounts": []string{"github"}, "decides": true})
	if _, err := service.HeldOwnerTools(home(), false)[0].Execute(t.Context(), propose); err != nil {
		t.Fatal(err)
	}
	card := waiting(1)[0]
	if !strings.Contains(card.Detail, "Bob on Telegram, account 2. Writes in: group.") || !strings.Contains(card.Detail, "GitHub (acme)") {
		t.Error(card.Detail)
	}
	if _, err := desk.Answer(card.ID, card.Hash, true); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if rules, _ := service.Rules(); len(rules) == 1 {
			break
		} else if time.Now().After(deadline) {
			t.Fatal("the rule was not saved")
		}
	}
	say("group", "file it", bob)
	chat.waitFor(t, "group", "Waiting for Bob")
	chat.waitFor(t, "group", `"title": "Crash"`)
	his := waiting(1)[0]
	if his.Title != "Make a change in GitHub (acme) for Bob?" || his.Shared.OwnerDecides {
		t.Errorf("%+v", his)
	}
	// A typed yes in the owner's chat is about something else.
	if err := desk.SetTypedYes(true); err != nil {
		t.Fatal(err)
	}
	if _, answered, err := desk.AnswerTyped(f.chat, "yes", time.Now().Add(time.Minute)); answered || err != nil {
		t.Error("a typed yes allowed a request from the group", err)
	}
	if len(posted) != 0 {
		t.Fatal("something was sent before anybody allowed it")
	}
	chat.mu.Lock()
	total := chat.sent // The adapter does not keep which text had the button, so all are tried.
	chat.mu.Unlock()
	yes := 0
	for i := range total {
		chat.in <- channels.Incoming{ID: "press-" + strconv.Itoa(i), Chat: channels.Chat{ID: "group", Name: "group"}, From: bob, ReplyTo: "sent-" + strconv.Itoa(i+1), Choice: &yes}
	}
	select {
	case got := <-posted:
		if got != `POST {"title":"Crash"}` {
			t.Error(got)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("Bob's button did nothing")
	}
	select {
	case text := <-news:
		if !strings.Contains(text, `Bob approved a change that they asked for in "group"`) {
			t.Error(text)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("the owner did not hear what Bob approved")
	}
}

func TestASharedChatUsesOnlyReadingToolsOfOtherServers(t *testing.T) {
	scope := connectors.Scope{ReadOnly: true}
	var passed []connectors.Scope
	guard := sharedGuard(func() (connectors.Scope, error) { return scope, nil }, func(scope connectors.Scope) mcpclient.Guard {
		return func(context.Context, string, mcpclient.ToolDefinition, json.RawMessage) error {
			passed = append(passed, scope)
			return nil
		}
	})
	reads, writes := mcpclient.ToolDefinition{ReadOnly: true}, mcpclient.ToolDefinition{}
	if guard(t.Context(), "books", reads, nil) != nil || guard(t.Context(), "books", writes, nil) == nil {
		t.Error("without rights only reading is possible")
	}
	scope.Changes, scope.Origin.Shared = map[string]bool{"books": true, "drive": false}, &approvals.Shared{Person: "Bob"}
	for _, server := range []string{"books", "drive"} {
		if err := guard(t.Context(), server, writes, nil); err != nil {
			t.Error(err)
		}
	}
	if guard(t.Context(), "mail", writes, nil) == nil {
		t.Error("a server outside the rule was changed")
	}
	if len(passed) != 3 || passed[1].Origin.Shared.OwnerDecides || !passed[2].Origin.Shared.OwnerDecides {
		t.Errorf("%+v", passed)
	}
}
