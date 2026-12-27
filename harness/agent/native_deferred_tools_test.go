package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	sessionformat "kami/harness/session"
	"kami/internal/modeldata"
)

type namedProbe struct {
	name string
	ran  *[]string
}

func (p namedProbe) Spec() ToolSpec {
	return ToolSpec{Name: p.name, Description: "Does the work of " + p.name + ". LONG GUIDANCE that belongs to the definition.", Parameters: json.RawMessage(`{"type":"object"}`)}
}
func (namedProbe) Validate(json.RawMessage) error { return nil }
func (p namedProbe) Execute(context.Context, json.RawMessage) (string, error) {
	*p.ran = append(*p.ran, p.name)
	return "ok", nil
}

func specNames(specs []ToolSpec) string {
	var names []string
	for _, spec := range specs {
		names = append(names, spec.Name)
	}
	return strings.Join(names, " ")
}

func TestOnlyEverydayToolsAreSentUntilOthersAreLoaded(t *testing.T) {
	ctx := context.Background()
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: "deferred", CreatedAt: 1}, &nativeTestJournal{})
	if err != nil {
		t.Fatal(err)
	}
	var ran, sent, prompts []string
	model := dynamicModel(func(_ context.Context, messages []Message, specs []ToolSpec) (modeldata.AssistantMessage, error) {
		sent = append(sent, specNames(specs))
		prompts = append(prompts, messages[0].Content)
		call := func(name, arguments string) (modeldata.AssistantMessage, error) {
			return modeldata.AssistantMessage{ToolCalls: []modeldata.ToolRequest{{ID: fmt.Sprint("call-", len(sent)), Name: name, Arguments: arguments}}}, nil
		}
		switch len(sent) {
		case 1:
			return call(LoadToolsName, `{"names":["rare_4","rare_2","no_such"]}`)
		case 2:
			return call("rare_4", `{}`)
		}
		return modeldata.AssistantMessage{Content: "done"}, nil
	})
	tools := []Tool{namedProbe{"rare_1", &ran}, namedProbe{"everyday", &ran}}
	for i := 2; i < 9; i++ {
		tools = append(tools, namedProbe{fmt.Sprint("rare_", i), &ran})
	}
	open := func() *NativeLoop {
		loop, err := NewNativeLoop(live, model, "provider", "model", "PROMPT", nil, 9, 9)
		if err != nil {
			t.Fatal(err)
		}
		loop.SetEverydayTools("everyday", "not_here")
		loop.SetToolSource(func(context.Context, string) ([]Tool, error) { return tools, nil })
		return loop
	}
	say := func(loop *NativeLoop, text string) {
		if _, err := loop.AcceptText(ctx, text); err != nil {
			t.Fatal(err)
		}
		if _, _, err := loop.RunNext(ctx); err != nil {
			t.Fatal(err)
		}
	}
	say(open(), "first")
	// What was loaded stays, also after a restart, and in its place.
	say(open(), "second")
	want := []string{"everyday load_tools", "everyday load_tools rare_4 rare_2", "everyday load_tools rare_4 rare_2", "everyday load_tools rare_4 rare_2"}
	if !slices.Equal(sent, want) {
		t.Fatalf("definitions in the requests:\n%s", strings.Join(sent, "\n"))
	}
	if !slices.Equal(ran, []string{"rare_4"}) {
		t.Fatalf("ran %v", ran)
	}
	for _, prompt := range prompts {
		if prompt != prompts[0] {
			t.Fatal("loading a tool changed the system prompt")
		}
	}
	if !strings.Contains(prompts[0], "\n- rare_1: Does the work of rare_1.") || strings.Contains(prompts[0], "- everyday") || strings.Contains(prompts[0], "LONG GUIDANCE") {
		t.Fatalf("the list of tools is wrong:\n%s", prompts[0])
	}
	var answer string
	for _, event := range live.Events() {
		if event.Type == "tool/result" && answer == "" {
			answer = string(event.Data)
		}
	}
	if !strings.Contains(answer, "rare_4, rare_2") || !strings.Contains(answer, "There is no no_such") {
		t.Fatalf("answer of load_tools: %s", answer)
	}
}

func TestFewToolsAreAllSent(t *testing.T) {
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: "few", CreatedAt: 1}, &nativeTestJournal{})
	if err != nil {
		t.Fatal(err)
	}
	sent := ""
	loop, err := NewNativeLoop(live, dynamicModel(func(_ context.Context, messages []Message, specs []ToolSpec) (modeldata.AssistantMessage, error) {
		sent = specNames(specs)
		if strings.Contains(messages[0].Content, "More tools") {
			t.Error("a list without anything to load")
		}
		return modeldata.AssistantMessage{Content: "done"}, nil
	}), "provider", "model", "PROMPT", nil, 4, 4)
	if err != nil {
		t.Fatal(err)
	}
	loop.SetEverydayTools("everyday")
	loop.SetToolSource(func(context.Context, string) ([]Tool, error) {
		return []Tool{namedProbe{"everyday", new([]string)}, namedProbe{"rare_1", new([]string)}}, nil
	})
	if _, err := loop.AcceptText(context.Background(), "hello"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := loop.RunNext(context.Background()); err != nil {
		t.Fatal(err)
	}
	if sent != "everyday rare_1" {
		t.Fatalf("sent %q", sent)
	}
}
