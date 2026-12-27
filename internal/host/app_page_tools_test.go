package host

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/clock"
	sessionformat "kami/harness/session"
	"kami/internal/approvals"
	"kami/internal/apps"
)

type longTool struct{}

func (longTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "long_answer", Parameters: json.RawMessage(`{"type":"object"}`)}
}
func (longTool) Validate(json.RawMessage) error { return nil }
func (longTool) Execute(context.Context, json.RawMessage) (string, error) {
	return strings.Repeat("x", 300<<10), nil
}
func (longTool) ContributionSource() string { return "builtin:tools" }

// pages has the tools of the real Host for the pages of apps, with two chats of the owner.
func pages(t *testing.T) (c *connected, main, other string) {
	t.Helper()
	c = newConnected(t)
	root := t.TempDir()
	main, other = c.account.Snapshot().MainSessionID, uuid.NewString()
	definition, err := newHostPresetRegistry().Resolve(t.Context(), agentpreset.Standard)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{main, other} {
		store := sessionformat.FileStore{Root: sessionLogRoot(root), ProjectCWD: root, Claim: (&sessionformat.ProcessClaims{}).Acquire}
		journal, err := store.Create(t.Context(), sessionformat.Header{Type: "session", Version: sessionformat.Version, ID: id, CreatedAt: clock.Now().UnixMilli(), CWD: root, AgentPreset: definition.Definition().ID})
		if err != nil {
			t.Fatal(err)
		}
		if err := journal.Close(); err != nil {
			t.Fatal(err)
		}
	}
	source := &cliToolSource{root: root, presets: newHostPresetRegistry(), connectors: c.host.connectors, mcp: c.servers, apps: c.store,
		plugins: func(context.Context, string) ([]agent.Tool, error) { return []agent.Tool{longTool{}}, nil }}
	t.Cleanup(source.Close)
	c.host.tools = (&cliToolCatalog{source: source.tools}).tools
	c.host.known = func(ctx context.Context, chat string) bool {
		_, err := findHostSession(ctx, root, chat)
		return err == nil
	}
	return c, main, other
}

type pageAnswer struct {
	Text    string
	IsError bool
}

func (c *connected) use(app apps.App, chat, name, arguments string) pageAnswer {
	c.t.Helper()
	body, _ := json.Marshal(map[string]any{"name": name, "arguments": json.RawMessage(arguments), "chat": chat})
	var answer pageAnswer
	if err := json.Unmarshal([]byte(c.call("POST", "/v1/apps/"+app.ID+"/tools/call", string(body), 200)), &answer); err != nil {
		c.t.Fatal(err)
	}
	return answer
}

func (c *connected) offered(app apps.App, chat string) (names []string) {
	c.t.Helper()
	var specs []agent.ToolSpec
	if err := json.Unmarshal([]byte(c.call("GET", "/v1/apps/"+app.ID+"/tools?chat="+chat, "", 200)), &specs); err != nil {
		c.t.Fatal(err)
	}
	for _, spec := range specs {
		names = append(names, spec.Name)
	}
	return names
}

func deletion(number int) string {
	raw, _ := json.Marshal(deleteItem(number))
	return string(raw)
}

const reading = `{"connection":"todoist","method":"GET","url":"https://api.todoist.com/api/v1/tasks","reason":"Show the tasks"}`

func TestThePageOfAnOwnAppUsesKamisTools(t *testing.T) {
	c, main, other := pages(t)
	app := c.own()
	if got := c.use(app, other, "connected_api", reading); got.IsError || !strings.Contains(got.Text, "HTTP 200") {
		t.Fatalf("%+v", got)
	}
	if names := c.offered(app, other); !slices.Contains(names, "connected_api") || slices.Contains(names, "app") || slices.Contains(names, "show_app") {
		t.Fatal(names)
	}
	if got := c.use(app, other, "long_answer", `{}`); got.IsError || len(got.Text) != 300<<10 {
		t.Fatalf("%d bytes", len(got.Text))
	}
	if got := c.use(app, other, "app", `{"operation":"list"}`); !got.IsError {
		t.Fatal("a page reached the records of other apps")
	}

	// A job of the same app ran before, in the main chat. What the page changes asks where the
	// page is, with an account and with a tool server; and what it loaded stays.
	job := apps.JobProcess{App: app.ID, Session: "a-run", Temporary: t.TempDir()}
	if list, err := c.host.kamiTools(t.Context(), job); err != nil || len(list) == 0 {
		t.Fatal(list, err)
	} else if at := slices.IndexFunc(list, func(tool agent.Tool) bool { return tool.Spec().Name == "mcp__notes__load_tools" }); at < 0 {
		t.Fatal("no tool server")
	} else if _, err := list[at].Execute(t.Context(), json.RawMessage(`{"tools":["create"]}`)); err != nil {
		t.Fatal(err)
	}
	if got := c.use(app, other, "mcp__notes__load_tools", `{"tools":["look","create"]}`); got.IsError {
		t.Fatal(got.Text)
	}
	if got := c.use(app, other, "mcp__notes__look", `{}`); got.IsError || got.Text != "seen in notes" {
		t.Fatalf("%+v", got)
	}
	for chat, number := range map[string]int{other: 1, main: 2, "": 3, uuid.NewString(): 4} {
		if got := c.use(app, chat, "connected_api", deletion(number)); got.IsError || !strings.Contains(got.Text, approvals.WaitText) {
			t.Fatalf("%+v", got)
		}
	}
	chats := map[string]int{}
	waiting, err := c.desk.Waiting()
	if err != nil {
		t.Fatal(err)
	}
	for _, request := range waiting {
		chats[request.Chat]++
	}
	if len(chats) != 2 || chats[other] != 1 || chats[main] != 3 || len(c.made()) != 0 {
		t.Fatalf("asked in %v, changed %v", chats, c.made())
	}
}

func TestThePageOfAMarketAppHasItsConnectionsOnly(t *testing.T) {
	c, _, other := pages(t)
	app := c.installJob("")
	if names := c.offered(app, other); len(names) != 0 {
		t.Fatal(names)
	}
	if got := c.use(app, other, "connected_api", reading); !got.IsError || !strings.Contains(got.Text, "not available") {
		t.Fatalf("%+v", got)
	}
	// It needs no permission for jobs.
	c.grant(app, `{"connections":["todoist","notes"]}`)
	if got := c.use(app, other, "connected_api", reading); got.IsError || !strings.Contains(got.Text, "HTTP 200") {
		t.Fatalf("%+v", got)
	}
	if got := c.use(app, other, "connected_api", deletion(1)); !got.IsError {
		t.Fatalf("a change without the grant: %+v", got)
	}
	if names := c.offered(app, other); slices.Contains(names, "long_answer") || slices.Contains(names, "memory") {
		t.Fatal(names)
	}

	c.grant(app, `{"connections":["todoist","notes"],"allowConnectionWrites":true}`)
	if got := c.use(app, other, "mcp__notes__load_tools", `{"tools":["create"]}`); got.IsError {
		t.Fatal(got.Text)
	}
	for name, arguments := range map[string]string{"mcp__notes__create": `{}`, "connected_api": deletion(2)} {
		if got := c.use(app, other, name, arguments); got.IsError || !strings.Contains(got.Text, approvals.WaitText) {
			t.Fatalf("%s: %+v", name, got)
		}
	}
	waiting, err := c.desk.Waiting()
	if err != nil || len(waiting) != 2 || waiting[0].Chat != other || waiting[1].Chat != other {
		t.Fatal(waiting, err)
	}
	c.host.changed(apps.Change{App: app.ID, Deleted: true})
	if len(c.host.mcpScopes) != 0 {
		t.Error("what the page of a deleted app loaded is still there")
	}
	c.call("GET", "/v1/apps/6d1f3c1e-0000-4000-8000-000000000000/tools", "", 404)
}

func TestShowAppGivesItsInputToAWidget(t *testing.T) {
	c := newAppFetchFixture(t, t.TempDir())
	tool := showAppTool{store: c.store}
	show := func(app apps.App, input string) (string, string) {
		t.Helper()
		text, meta, err := tool.ExecutePresented(t.Context(), json.RawMessage(`{"id":"`+app.ID+`"`+input+`}`))
		if err != nil {
			t.Fatal(err)
		}
		return text, string(meta)
	}
	widget, picture := c.install(`{"widget":{"height":220,"example":{"day":"Friday"}}}`), c.install(`{}`)
	if text, meta := show(widget, `,"input":{"day":"Friday"}`); !strings.Contains(text, "as a widget") || meta != `{"app":{"id":"`+widget.ID+`","input":{"day":"Friday"}}}` {
		t.Error(text, meta)
	}
	if text, meta := show(widget, ""); !strings.Contains(text, "as a widget") || meta != `{"app":{"id":"`+widget.ID+`"}}` {
		t.Error(text, meta)
	}
	if text, meta := show(picture, `,"input":1`); !strings.Contains(text, "the input was not used") || meta != `{"app":{"id":"`+picture.ID+`"}}` {
		t.Error(text, meta)
	}
	if err := tool.Validate(json.RawMessage(`{"id":"` + widget.ID + `","input":"` + strings.Repeat("x", 17<<10) + `"}`)); err == nil {
		t.Error("an input over 16 KB")
	}
	out, err := appTool{store: c.store, fileRoot: filepath.Dir(widget.ProjectPath)}.Execute(t.Context(), json.RawMessage(`{"operation":"inspect","id":"`+widget.ID+`"}`))
	if err != nil || !strings.Contains(out, `"widget":{"height":220,"example":{"day":"Friday"}}`) {
		t.Error(out, err)
	}
}
