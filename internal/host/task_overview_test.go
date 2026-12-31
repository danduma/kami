package host

import (
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/harness/tools"
	"kami/internal/cliagents/tasks"
)

// Two agents search for one chat. With the first result the chat hears that the other still
// works, with the second that it was the last. The background Agent sees what the chat has
// under way, so that it does not begin the same search.
func TestAChatHearsWhatElseWorksForIt(t *testing.T) {
	f := newBackgroundFixture(t, t.TempDir(), uuid.NewString(), scriptedModel(t, func(int, string) []any { return backgroundText("Noted.") }), false)
	service := new(atomic.Pointer[tasks.Service])
	f.b.approvals.tasks = service
	tape := filepath.Join(t.TempDir(), "codex.jsonl")
	put := func(answer string) (finish func()) {
		t.Helper()
		held, finish := heldTurn(t, "start", answer)
		if err := os.Rename(held, tape); err != nil {
			t.Fatal(err)
		}
		return finish
	}
	first := put("Three boats have a free cabin.")
	host := openRecordedTasks(t, f.native, f.b.root, tape, taskHooks{Deliver: deliverTaskNews(f.native, nil, besideTask(service)), Opened: service.Store})
	chat := uuid.NewString()
	if _, err := f.native.Activate(t.Context(), chat, false); err != nil {
		t.Fatal(err)
	}
	if rows := f.b.agentsSection(t.Context(), "own", time.Now()); rows != nil {
		t.Fatal("nobody works yet", rows)
	}
	desk := taskDesk{host: func() *hostCLIAgents { return host }, chat: chat, workspace: t.TempDir()}
	start := func(name string, number int) {
		t.Helper()
		if _, err := desk.Start(t.Context(), tools.AgentTask{Description: name, Job: "Travel planner", Prompt: "Look for a cabin."}); err != nil {
			t.Fatal(err)
		}
		eventually(t, name+" is at work", func() bool {
			list, err := host.Tasks.List(t.Context(), chat)
			return err == nil && len(list) == number && list[number-1].State == "running"
		})
	}
	start("Ferries", 1)
	second := put("The night train is full.")
	start("Trains", 2)

	section := func(own string, now time.Time) string {
		t.Helper()
		all := f.b.agentsSection(t.Context(), own, now)
		if len(all) == 0 {
			return ""
		}
		return all[0].Text
	}
	if text := section("own", time.Now()); !strings.Contains(text, `"task":"Trains","chat":"`+chat+`"`) || !strings.Contains(text, `"task":"Ferries"`) || strings.Contains(text, `"yours"`) {
		t.Fatal(text)
	}
	if text := section(chat, time.Now()); strings.Count(text, `"yours":true`) != 2 {
		t.Fatal(text)
	}

	first()
	eventually(t, "the first result", func() bool { return strings.Contains(chatSaid(t, f.native, chat), "Three boats") })
	if said := chatSaid(t, f.native, chat); !strings.Contains(said, `[Still at work for this chat: \"Trains\". The results come by themselves.]`) || strings.Contains(said, "No other agent") {
		t.Fatal(said)
	}
	second()
	eventually(t, "the second result", func() bool { return strings.Contains(chatSaid(t, f.native, chat), "night train is full") })
	if said := chatSaid(t, f.native, chat); strings.Count(said, "[No other agent is at work for this chat.]") != 1 {
		t.Fatal(said)
	}
	eventually(t, "both are done", func() bool { return strings.Count(section("own", time.Now()), `"state":"completed"`) == 2 })
	if text := section("own", time.Now().Add(overviewSpan+time.Minute)); text != "" {
		t.Fatal("old work is still shown", text)
	}
}
