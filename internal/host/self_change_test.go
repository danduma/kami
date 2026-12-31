package host

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/internal/approvals"
	"kami/internal/board"
	"kami/internal/cliagents/tasks"
	"kami/internal/hostruntime"
	"kami/internal/keeper/protocol"
	"kami/internal/selfchange"
	"kami/internal/topics"
)

// installedKami stands for the recovery service: every version works, and is installed at once.
type installedKami struct {
	mu     sync.Mutex
	status protocol.Status
	gone   bool
}

func (k *installedKami) Status(context.Context) (protocol.Status, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.gone {
		return protocol.Status{}, selfchange.ErrNoKeeper
	}
	return k.status, nil
}

func (k *installedKami) Source(context.Context, string) (io.ReadCloser, error) {
	var out bytes.Buffer
	archive := tar.NewWriter(&out)
	text := "one\n"
	err := errors.Join(archive.WriteHeader(&tar.Header{Name: "kami.txt", Mode: 0o644, Size: int64(len(text))}))
	_, wrote := archive.Write([]byte(text))
	return io.NopCloser(&out), errors.Join(err, wrote, archive.Close())
}

func (k *installedKami) Update(context.Context, string) error { return nil }
func (k *installedKami) Look(context.Context) error           { return nil }
func (k *installedKami) Choose(_ context.Context, version string) error {
	return k.Install(context.Background(), version)
}

func (k *installedKami) Build(_ context.Context, version, _ string, _ bool, _, _ string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.status.Build = &protocol.Build{Version: version, State: protocol.BuildReady}
	k.status.Versions = append(k.status.Versions, protocol.Release{ID: version})
	return nil
}

func (k *installedKami) StopBuild(context.Context) error { return nil }

func (k *installedKami) Install(_ context.Context, version string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.status.Running = version
	k.status.Events = append(k.status.Events, protocol.Event{ID: version, Kind: "installed", Version: version})
	return nil
}
func (k *installedKami) Keep(context.Context, string) error { return nil }
func (k *installedKami) Back(context.Context) error         { return nil }

type toolsAtHand struct{}

func (toolsAtHand) Ensure(context.Context) error { return nil }

type selfFixture struct {
	*testing.T
	root, main string
	native     *hostruntime.NativeHost
	desk       *approvalDesk
	topics     *topics.Service
	kami       *installedKami
	self       *selfDesk
	agents     *hostCLIAgents
	planned    tasks.Approval // of the turn that uses the tool
	archived   sync.Map

	mu     sync.Mutex
	answer func(body string) []any // of the model
	bodies []string
}

func newSelfFixture(t *testing.T) *selfFixture {
	t.Helper()
	f := &selfFixture{T: t, root: t.TempDir(), main: uuid.NewString(), kami: &installedKami{status: protocol.Status{Running: "factory", Kept: "factory", Release: "one"}}}
	endpoint := scriptedModel(t, func(_ int, body string) []any {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.bodies = append(f.bodies, body)
		if f.answer != nil {
			if answer := f.answer(body); answer != nil {
				return answer
			}
		}
		return backgroundText("Noted.")
	})
	f.native = newBackgroundFixture(t, f.root, f.main, endpoint).native
	f.native.Archived = func(id string) (bool, error) { _, gone := f.archived.Load(id); return gone, nil }
	pages, err := board.Open(filepath.Join(f.root, "board.json"))
	f.must(err)
	f.desk, err = openApprovals(filepath.Join(f.root, "approvals.sqlite"), f.native, pages)
	f.must(err)
	folder := memory.NewFolder(filepath.Join(f.root, "memory"))
	f.must(folder.Prepare())
	chats := topicChats{native: f.native, root: f.root, claim: (&sessionformat.ProcessClaims{}).Acquire}
	f.topics = topics.New(folder, filepath.Join(f.root, ".dsh", "storages", "topics.json"), chats)
	f.must(f.topics.Prepare(t.Context()))
	f.self, err = openSelf(selfOptions{Folder: filepath.Join(f.root, ".dsh", "self"), Keeper: f.kami, Tools: toolsAtHand{}, Approvals: f.desk, Native: f.native, Chats: chats,
		Topics: f.topics, Agents: func() *hostCLIAgents { return f.agents }})
	f.must(err)
	build := f.native.Build
	f.native.Build = func(id string, resume bool) (*hostruntime.NativeRuntime, error) {
		runtime, err := build(id, resume)
		if err == nil {
			runtime.Factory.LocalToolSource = func(context.Context, string) ([]agent.Tool, error) {
				return selfTools(f.self, id, func() tasks.Approval { return f.planned }, agentpreset.Selection{}), nil
			}
		}
		return runtime, err
	}
	f.must(f.desk.Start())
	t.Cleanup(func() { _ = f.desk.Close(context.Background()) })
	return f
}

func (f *selfFixture) must(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *selfFixture) run() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); f.self.run(ctx) }()
	f.Cleanup(func() { cancel(); <-done })
}

func (f *selfFixture) call(method, path, body string, want int) string {
	f.Helper()
	out := httptest.NewRecorder()
	f.self.handler().ServeHTTP(out, httptest.NewRequest(method, path, strings.NewReader(body)))
	if out.Code != want {
		f.Fatalf("%s %s: %d %s", method, path, out.Code, out.Body)
	}
	return out.Body.String()
}

func (f *selfFixture) view() (view selfView) {
	f.Helper()
	f.must(json.Unmarshal([]byte(f.call("GET", selfPath, "", http.StatusOK)), &view))
	return view
}

func (f *selfFixture) chatWith(text string) string {
	f.Helper()
	id := uuid.NewString()
	runtime, err := f.native.Activate(f.Context(), id, false)
	f.must(err)
	_, err = runtime.SubmitText(f.Context(), text)
	f.must(err)
	eventually(f.T, "the chat has a reply", func() bool { return strings.Contains(chatSaid(f.T, f.native, id), "assistant/message") })
	return id
}

func (f *selfFixture) allow(id string) {
	f.Helper()
	change, err := f.self.Get(id)
	f.must(err)
	card, err := f.desk.Get(change.Approval)
	f.must(err)
	_, err = f.desk.Answer(card.ID, card.Hash, true)
	f.must(err)
}

func (f *selfFixture) becomes(id, state string) {
	f.Helper()
	last := selfchange.Change{}
	eventually(f.T, "the change is "+state, func() bool {
		last, _ = f.self.Get(id)
		if last.Over() && last.State != state {
			f.Fatalf("the change is %s: %s", last.State, last.Reason)
		}
		return last.State == state
	})
}

// The whole way of a wish from another chat: that chat stays as it was, apart from what was
// wrong in it, and everything else is in the lasting chat.
func TestAWishForKamiGoesItsOwnWay(t *testing.T) {
	f := newSelfFixture(t)
	asked := f.chatWith("Where am I staying in Porto?")
	before := chatSaid(t, f.native, asked)
	f.agents = openRecordedTasks(t, f.native, f.root, codexTurns(t, "It asks for the booking first now. NO FINDINGS"), taskHooks{
		Deliver: f.self.news(deliverTaskNews(f.native, nil, nil)),
		Context: func(_ context.Context, task tasks.Task) (string, error) {
			if task.Change == "" || task.ReadOnly {
				return "", nil
			}
			return "", os.WriteFile(filepath.Join(task.Change, "kami.txt"), []byte("two\n"), 0o600)
		}})
	f.answer = func(body string) []any {
		if !strings.Contains(body, "[IMPROVE KAMI] The owner used") || strings.Contains(body, "function_call_output") {
			return nil
		}
		return backgroundCall("change_kami", map[string]any{"action": "propose", "apps": []string{}, "id": f.self.List()[0].ID, "title": "Read bookings first", "text": "Kami looks at the booking before it answers.", "correction": "The booking says Casa Azul."})
	}
	f.run()
	request, _ := json.Marshal(map[string]string{"request": "You named the wrong hotel.", "chat": asked})
	var change changeView
	f.must(json.Unmarshal([]byte(f.call("POST", selfPath+"/ask", string(request), http.StatusOK)), &change))
	if change.State != selfchange.Looking || change.Asked != asked {
		t.Fatalf("%+v", change)
	}
	f.becomes(change.ID, selfchange.Waiting)
	lasting := f.view().Chat
	if slug, err := f.topics.ChatTopic(lasting); err != nil || slug != "development" {
		t.Fatal(slug, err)
	}
	if said := chatSaid(t, f.native, lasting); !strings.Contains(said, "You named the wrong hotel.") || !strings.Contains(said, "Where am I staying in Porto?") {
		t.Fatal(said)
	}
	eventually(t, "the chat corrects itself", func() bool {
		said := strings.TrimPrefix(chatSaid(t, f.native, asked), before)
		return strings.Contains(said, "Casa Azul") && strings.Contains(said, lasting) && strings.Contains(said, "assistant/message")
	})
	if said := chatSaid(t, f.native, asked); strings.Contains(said, "You named the wrong hotel.") {
		t.Fatal("the wish was posted into the chat it was asked in")
	}

	waiting, err := f.desk.waitingChanges()
	if err != nil || len(waiting) != 1 || waiting[0].Change == nil || waiting[0].Change.State != selfchange.Waiting || waiting[0].Chat != lasting {
		t.Fatalf("%+v %v", waiting, err)
	}
	f.allow(change.ID)
	f.becomes(change.ID, selfchange.Ready)
	view := f.view()
	if got := view.Changes[0]; !slices.Equal(got.Files, []string{"kami.txt"}) || got.On || got.Said == "" || !view.Available {
		t.Fatalf("%+v", got)
	}
	f.allow(change.ID)
	f.becomes(change.ID, selfchange.Installed)
	if !f.view().Changes[0].On {
		t.Fatal("the change does not count as on")
	}
	eventually(t, "the lasting chat hears that it is installed", func() bool {
		return strings.Contains(chatSaid(t, f.native, lasting), "is installed, and Kami runs with it")
	})
	if said := chatSaid(t, f.native, lasting); strings.Contains(said, "It asks for the booking first now") {
		t.Fatal("the lasting chat got the report of the agent, which is on the card")
	}

	f.call("POST", selfPath+"/changes/"+change.ID+"/hide", "", http.StatusOK)
	f.call("POST", selfPath+"/changes/"+change.ID+"/stop", "", http.StatusConflict)
	f.call("POST", selfPath+"/changes/none/stop", "", http.StatusNotFound)
	if !f.view().Changes[0].Seen {
		t.Fatal("it is still shown in the chat that asked")
	}
}

func TestTheChatWhereKamiIsChangedIsOne(t *testing.T) {
	f := newSelfFixture(t)
	first, err := f.self.chat(t.Context())
	f.must(err)
	if again, err := f.self.chat(t.Context()); err != nil || again != first {
		t.Fatal(again, err)
	}
	// The owner moves it, and it stays there.
	f.must(f.topics.MoveChat(t.Context(), first, "work"))
	if _, err := f.self.chat(t.Context()); err != nil {
		t.Fatal(err)
	}
	if slug, _ := f.topics.ChatTopic(first); slug != "work" {
		t.Fatal("it was moved back to", slug)
	}
	// The owner deletes it and puts the topic away: the next one stands beside the topics.
	header, err := findHostSession(t.Context(), f.root, first)
	f.must(err)
	f.must(archiveChat(t.Context(), sessionformat.FileStore{Root: sessionLogRoot(f.root), ProjectCWD: header.CWD}, first))
	_, err = f.topics.Archive(t.Context(), "development", true)
	f.must(err)
	next, err := f.self.chat(t.Context())
	if err != nil || next == first {
		t.Fatal(next, err)
	}
	if slug, _ := f.topics.ChatTopic(next); slug != "" {
		t.Fatal("it is in", slug)
	}
}

func TestAWishThatNeedsNoNewProgram(t *testing.T) {
	f := newSelfFixture(t)
	f.kami.gone = true // Without a recovery service Kami can still look into it.
	f.answer = func(body string) []any {
		if !strings.Contains(body, "[IMPROVE KAMI] The owner used") || strings.Contains(body, "function_call_output") {
			return nil
		}
		return backgroundCall("change_kami", map[string]string{"action": "settle", "id": f.self.List()[0].ID, "text": "Kami says it shorter from now on."})
	}
	f.run()
	asked := f.chatWith("Hello")
	before := chatSaid(t, f.native, asked)
	change, err := f.self.ask(t.Context(), "Shorter answers.", asked, "phone")
	f.must(err)
	f.becomes(change.ID, selfchange.Settled)
	if after := chatSaid(t, f.native, asked); after != before {
		t.Fatal("the chat that asked was told, though nothing in it was wrong", after)
	}
	if view := f.view(); view.Available || view.Changes[0].Reason != "Kami says it shorter from now on." {
		t.Fatalf("%+v", view)
	}
	tool := selfTool{desk: f.self, chat: asked}
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"action":"propose","title":"A","text":"B","apps":[]}`)); err == nil || !strings.Contains(err.Error(), "install.sh --update") {
		t.Fatal(err)
	}
}

// The owner's button decides on it, as on every other change to Kami.
func TestAScheduledTaskProposesAChangeOfKami(t *testing.T) {
	f := newSelfFixture(t)
	tool := selfTool{desk: f.self, chat: f.main, turn: func() tasks.Approval { return tasks.Approval{Notes: []string{"topics/work/scheduled/news.md"}} }}
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"action":"propose","title":"Bigger letters","text":"The letters get bigger.","apps":["web","phone"]}`)); err != nil {
		t.Fatal(err)
	}
	list := f.self.List()
	if len(list) != 1 || list[0].State != selfchange.Waiting || list[0].Approval == "" {
		t.Fatalf("it does not wait for the owner: %+v", list)
	}
	// Kami says that there is too little room before the owner allows what cannot be built.
	room := func(free uint64) {
		f.kami.mu.Lock()
		defer f.kami.mu.Unlock()
		f.kami.status.Room = &protocol.Room{Free: free, Needed: 10 << 30}
	}
	room(3 << 30)
	short, err := tool.Execute(t.Context(), json.RawMessage(`{"action":"propose","title":"Smaller letters","text":"The letters get smaller.","apps":["web","phone"]}`))
	if err != nil || !strings.Contains(short, "has 3.0 GB free. A change needs about 10 GB") {
		t.Fatal(short, err)
	}
	room(11 << 30)
	if enough, err := tool.Execute(t.Context(), json.RawMessage(`{"action":"list"}`)); err != nil || strings.Contains(enough, "GB free") {
		t.Fatal(enough, err)
	}
	settle, _ := json.Marshal(map[string]string{"action": "settle", "id": list[0].ID, "text": "Done."})
	if _, err := tool.Execute(t.Context(), settle); err == nil {
		t.Fatal("it ended a wish")
	}
	if _, err := tool.Execute(t.Context(), json.RawMessage(`{"action":"list"}`)); err != nil {
		t.Fatal(err)
	}
}

func TestAFailedChangeIsTold(t *testing.T) {
	f := newSelfFixture(t)
	f.run()
	change, err := f.self.Propose(t.Context(), "", "Bigger letters", "Bigger letters, please.", "The letters get bigger.")
	f.must(err)
	f.allow(change.ID) // There is no agent.
	f.becomes(change.ID, selfchange.Failed)
	lasting := f.view().Chat
	eventually(t, "the lasting chat hears why", func() bool {
		return strings.Contains(chatSaid(t, f.native, lasting), "could not be made")
	})
	if text, quiet := kamiOutcome(approvals.Request{Draft: approvals.Draft{Card: approvals.Card{Title: "Bigger letters"}}, State: approvals.Refused}, selfchange.Change{}); !quiet || !strings.Contains(text, "said no") {
		t.Fatal(text)
	}
}
