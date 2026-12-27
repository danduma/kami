package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// LoadToolsName is the tool that puts the definitions of others into the requests.
const LoadToolsName = "load_tools"

// fewTools is how many tools beside the everyday ones are sent rather than listed.
const fewTools = 5

// SetEverydayTools names the tools whose definitions are in every request. The others are
// only listed in the system prompt, one line each, until the model asks for them. Every
// definition is in every request and some providers send them back several times, so a
// long list costs seconds before the first word. Without names, all are sent.
func (a *NativeLoop) SetEverydayTools(names ...string) { a.everydayTools = names }

func (a *NativeLoop) listedOnly(name string) bool {
	return name != LoadToolsName && !slices.Contains(a.everydayTools, name)
}

// withLoader adds load_tools where enough tools are only listed.
func (a *NativeLoop) withLoader(tools []Tool) []Tool {
	if len(a.everydayTools) == 0 {
		return tools
	}
	listed := 0
	for _, tool := range tools {
		if tool == nil {
			return tools // installTools refuses it.
		}
		if a.listedOnly(tool.Spec().Name) {
			listed++
		}
	}
	if listed <= fewTools {
		return tools
	}
	return append(slices.Clone(tools), loadTools{a})
}

// toolList is the part of the system prompt that names the tools without a definition. It
// does not depend on what was loaded, so that the prompt stays the same through a chat.
func (a *NativeLoop) toolList() string {
	if a.tools[LoadToolsName] == nil {
		return ""
	}
	var list strings.Builder
	list.WriteString("# More tools\n\nYou have these tools too. Before you call one that is not among your tool definitions, get its definition with " + LoadToolsName + ", with all that the task needs in one call. They are as much yours as the others: never say that you lack one of them, and do not mention that you load them.\n")
	for _, spec := range a.toolSpecs {
		if a.listedOnly(spec.Name) {
			fmt.Fprintf(&list, "\n- %s: %s", spec.Name, toolHint(spec.Description))
		}
	}
	return list.String()
}

// toolHint is the first sentence of a description, which says what the tool is for.
func toolHint(description string) string {
	hint := strings.Join(strings.Fields(description), " ")
	if end := strings.Index(hint, ". "); end >= 0 {
		hint = hint[:end+1]
	}
	const limit = 140
	if runes := []rune(hint); len(runes) > limit {
		hint = string(runes[:limit])
		if space := strings.LastIndexByte(hint, ' '); space > 0 {
			hint = hint[:space]
		}
		hint += "…"
	}
	return hint
}

// chooseTools takes the everyday tools, then what the visible conversation has loaded or
// used, in that order: a definition that arrives late moves none of those before it. After
// a summary only what is still used comes back.
func (a *NativeLoop) chooseTools() error {
	if a.tools[LoadToolsName] == nil {
		a.sentTools = a.toolSpecs
		return nil
	}
	messages, err := a.modelMessages()
	if err != nil {
		return err
	}
	var wanted []string
	for _, message := range messages {
		for _, call := range message.ToolCalls {
			if call.Name != LoadToolsName {
				wanted = append(wanted, call.Name)
				continue
			}
			var asked struct{ Names []string }
			_ = json.Unmarshal([]byte(call.Arguments), &asked)
			wanted = append(wanted, asked.Names...)
		}
	}
	sent := make([]ToolSpec, 0, len(a.everydayTools)+1)
	for _, spec := range a.toolSpecs {
		if !a.listedOnly(spec.Name) {
			sent = append(sent, spec)
		}
	}
	for _, name := range wanted {
		if !a.listedOnly(name) || slices.ContainsFunc(sent, func(spec ToolSpec) bool { return spec.Name == name }) {
			continue
		}
		if i := slices.IndexFunc(a.toolSpecs, func(spec ToolSpec) bool { return spec.Name == name }); i >= 0 {
			sent = append(sent, a.toolSpecs[i])
		}
	}
	a.sentTools = sent
	return nil
}

// requestTools are the definitions that the present step sends.
func (a *NativeLoop) requestTools() ([]ToolSpec, error) {
	if a.sentTools == nil {
		if err := a.chooseTools(); err != nil {
			return nil, err
		}
	}
	return a.sentTools, nil
}

type loadTools struct{ loop *NativeLoop }

func (loadTools) Spec() ToolSpec {
	return ToolSpec{Name: LoadToolsName, ParallelSafe: true,
		Description: "Get the definitions of tools that the system prompt lists under More tools. You can call them from your next step on, for the rest of the conversation.",
		Parameters:  json.RawMessage(`{"type":"object","properties":{"names":{"type":"array","items":{"type":"string"},"minItems":1,"description":"The exact names, all that the task needs."}},"required":["names"],"additionalProperties":false}`)}
}

func (loadTools) Validate(json.RawMessage) error { return nil }

// Execute only checks the names. chooseTools reads the call itself from the conversation.
func (t loadTools) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	var args struct{ Names []string }
	if err := json.Unmarshal(raw, &args); err != nil {
		return "", err
	}
	var known, unknown []string
	for _, name := range args.Names {
		if tool, _, _ := t.loop.lookupTool(ctx, name); tool == nil {
			unknown = append(unknown, name)
		} else {
			known = append(known, name)
		}
	}
	if len(known) == 0 {
		return "", errors.New("no such tool: " + strings.Join(unknown, ", "))
	}
	text := "You can call these now: " + strings.Join(known, ", ") + "."
	if len(unknown) > 0 {
		text += " There is no " + strings.Join(unknown, " or ") + "."
	}
	return text, nil
}
