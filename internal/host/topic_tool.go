package host

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/internal/topics"
)

// LocalToolSource layers bypass assembly's inherited-tool filter. Keep the
// owner's selection here, and leave channel tool grants unchanged. Starters suggest
// scheduled tasks, so they are only for a chat that can make some.
func topicTools(service *topics.Service, starters bool, selection agentpreset.Selection, events ...func(string, any)) []agent.Tool {
	if service == nil || !selection.Allows("topics", agentpreset.BuiltinToolSource("topics")) {
		return nil
	}
	tool := topicTool{service: service, starters: starters}
	if len(events) > 0 {
		tool.publish = events[0]
	}
	return []agent.Tool{tool}
}

type topicTool struct {
	service  *topics.Service
	starters bool
	publish  func(string, any)
}
type topicToolArgs struct {
	Action  string `json:"action"`
	Name    string `json:"name"`
	Slug    string `json:"slug"`
	Starter string `json:"starter"`
}

const topicToolText = `List, create or rename the owner's topics. A topic is an ordinary personal chat with its own lasting notes and chats. List returns active topics with immutable slugs and chat IDs. Create one when the owner asks. Each name is used once: create with the name of a topic that exists returns that topic, and brings it back if it was archived. When a subject keeps returning in the main chat, offer a topic and create it if the owner wants it. Rename changes its name while keeping its slug, notes and chat.
Save lasting facts in the memory tool under their subject, including facts learned in the main chat: place topics/<slug>. In a topic or one of its chats, use that topic's folder for facts about it. Facts about another subject go in that subject's folder; global preferences go in me. Use the listed slug rather than deriving it from the title. @ followed by a topic name brings its notes and rules into the current chat.`

var topicActions = []string{"list", "create", "rename"}

func (t topicTool) Spec() agent.ToolSpec {
	properties := map[string]any{
		"action": map[string]any{"type": "string", "enum": topicActions},
		"name":   map[string]string{"type": "string", "description": "create or rename: topic name, including spaces."},
		"slug":   map[string]string{"type": "string", "description": "rename: immutable slug returned by list or create."},
	}
	text := topicToolText
	if t.starters {
		var names []string
		starters, err := topics.Starters()
		if err != nil {
			slog.Error("read the topic starters", "error", err)
		}
		for _, starter := range starters {
			names = append(names, starter.Slug)
			text += "\nStarter " + starter.Slug + ": " + starter.Description
		}
		text += "\nCreate with starter returns suggested scheduled tasks. Nothing runs yet: ask the owner which of them to turn on, then make those with scheduled_tasks set and this topic, with the suggested times in the owner's time zone."
		properties["starter"] = map[string]any{"type": "string", "enum": names, "description": "create: a topic with suggested scheduled tasks. Name may be left out."}
	}
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"action"}, "properties": properties})
	return agent.ToolSpec{Name: "topics", Description: text, Parameters: parameters}
}

func (t topicTool) decode(raw json.RawMessage) (topicToolArgs, error) {
	var args topicToolArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&args); err != nil {
		return args, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return args, fmt.Errorf("topics needs one argument object")
	}
	if !slices.Contains(topicActions, args.Action) {
		return args, fmt.Errorf("topics action must be one of %s", strings.Join(topicActions, ", "))
	}
	blank := func(text string) bool { return strings.TrimSpace(text) == "" }
	switch {
	case args.Action == "create" && blank(args.Name) && blank(args.Starter), args.Action == "rename" && blank(args.Name):
		return args, fmt.Errorf("topics %s needs name", args.Action)
	case args.Starter != "" && (args.Action != "create" || !t.starters):
		return args, fmt.Errorf("topics %s takes no starter", args.Action)
	case args.Action == "rename" && blank(args.Slug):
		return args, fmt.Errorf("topics rename needs slug")
	}
	return args, nil
}
func (t topicTool) Validate(raw json.RawMessage) error { _, err := t.decode(raw); return err }
func (t topicTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	args, err := t.decode(raw)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	var result any
	switch args.Action {
	case "list":
		result, err = t.service.List(false)
	case "create":
		return t.create(ctx, args)
	case "rename":
		result, err = t.service.Rename(ctx, args.Slug, args.Name)
	}
	if err != nil {
		return "", err
	}
	if args.Action == "rename" && t.publish != nil {
		t.publish("topics.changed", result)
	}
	data, err := json.Marshal(result)
	return string(data), err
}

func (t topicTool) create(ctx context.Context, args topicToolArgs) (string, error) {
	var starter topics.Starter
	if args.Starter != "" {
		var err error
		if starter, err = topics.StarterFor(args.Starter); err != nil {
			return "", err
		}
	}
	topic, err := t.service.Create(ctx, cmp.Or(strings.TrimSpace(args.Name), starter.Title))
	if err != nil {
		return "", err
	}
	if t.publish != nil {
		t.publish("topics.changed", topic)
	}
	var result any = topic
	if args.Starter != "" {
		result = struct {
			topics.Topic
			Advice string                 `json:"advice"`
			Tasks  []topics.SuggestedTask `json:"suggestedTasks"`
		}{topic, starter.Advice, starter.Tasks}
	}
	data, err := json.Marshal(result)
	return string(data), err
}
