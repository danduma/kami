package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/internal/cliagents/tasks"
	"kami/internal/keeper/protocol"
	"kami/internal/selfchange"
)

// selfTools are for the owner's own chats, and for a CLI that runs one. The turn tells
// whether a scheduled task asks, which a chat knows only when the tool is called.
func selfTools(desk *selfDesk, chat string, turn func() tasks.Approval, selection agentpreset.Selection) []agent.Tool {
	if desk == nil || !selection.Allows("change_kami", agentpreset.BuiltinToolSource("change_kami")) {
		return nil
	}
	return []agent.Tool{selfTool{desk: desk, chat: chat, turn: turn}}
}

type selfTool struct {
	desk *selfDesk
	chat string
	turn func() tasks.Approval
}

type selfToolArgs struct {
	Action     string   `json:"action"`
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Text       string   `json:"text"`
	Correction string   `json:"correction"`
	Apps       []string `json:"apps"`
}

var selfActions = []string{"ask", "propose", "settle", "status", "list"}

const selfToolText = `Change Kami's own program: its server and the pages of its apps: web is the browser and the app for Mac and Windows, phone is the phone app. They have pages of their own, so a change that the owner sees belongs in both, unless they want it in one or it makes no sense in the other. Load the skill kami-developer before the first use in a chat. This goes on in one lasting chat, "Improve Kami".
ask: the owner wants Kami itself to be different, and this is another chat. It is looked into in the lasting chat. Say so here in one short line, and nothing about the work.
propose: shows the owner a card with what would be different. Only the owner's own button starts the work, and after it Kami has a coding agent make it, runs the checks and a second look, and shows a second card to install it. Start no agent for it yourself.
settle: ends a wish that needs no new program, once you have done what it needs. It also sets right a change that says it was taken back, if the Kami that runs now has it by itself.
In a scheduled task, look at list first, and propose only what is not there yet. What the owner refused stays refused.
status, list: how far changes are. A change is installed only if its state says installed.`

func (t selfTool) Spec() agent.ToolSpec {
	text := func(description string) map[string]string {
		return map[string]string{"type": "string", "description": description}
	}
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"action"}, "properties": map[string]any{
		"action":     map[string]any{"type": "string", "enum": selfActions},
		"id":         text("propose, settle, status: the id of the change. propose without it begins a new one."),
		"title":      text("propose: what will be different, in at most eight words, in the owner's language."),
		"text":       text("ask: what the owner wants, in their words. propose: what went wrong or is missing, what will be different and what stays the same, in two to five plain sentences without technical words, in the owner's language, with where in the app they will see it. settle: what was done instead, in one sentence for the owner."),
		"apps":       map[string]any{"type": "array", "items": map[string]any{"type": "string", "enum": selfchange.Apps}, "description": "propose: in which apps the owner will see it. Name both unless there is a reason, and then say the reason in text. Empty only if no page looks different."},
		"correction": text("propose, settle: what is right, if something was said wrongly in the chat that asked. That chat corrects itself at once."),
	}})
	return agent.ToolSpec{Name: "change_kami", Description: selfToolText, Parameters: parameters}
}

func (t selfTool) decode(raw json.RawMessage) (selfToolArgs, error) {
	var args selfToolArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&args); err != nil {
		return args, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return args, errors.New("change_kami needs one argument object")
	}
	blank := func(text string) bool { return strings.TrimSpace(text) == "" }
	switch {
	case !slices.Contains(selfActions, args.Action):
		return args, fmt.Errorf("change_kami action must be one of %s", strings.Join(selfActions, ", "))
	case args.Action == "propose" && (blank(args.Title) || blank(args.Text)):
		return args, errors.New("change_kami propose needs title and text")
	case args.Action == "propose" && args.Apps == nil:
		return args, errors.New("change_kami propose needs apps: web, phone or both, or an empty list if no page looks different")
	case slices.ContainsFunc(args.Apps, func(app string) bool { return !slices.Contains(selfchange.Apps, app) }):
		return args, fmt.Errorf("change_kami apps can be %s", strings.Join(selfchange.Apps, ", "))
	case (args.Action == "ask" || args.Action == "settle") && blank(args.Text):
		return args, fmt.Errorf("change_kami %s needs text", args.Action)
	case (args.Action == "settle" || args.Action == "status") && blank(args.ID):
		return args, fmt.Errorf("change_kami %s needs id", args.Action)
	}
	return args, nil
}

func (t selfTool) Validate(raw json.RawMessage) error { _, err := t.decode(raw); return err }

func (t selfTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	args, err := t.decode(raw)
	if err != nil {
		return "", err
	}
	// What a scheduled task proposes waits for the owner's button like everything else. A wish of
	// the owner's is not its to close.
	if args.Action == "settle" && t.turn != nil && len(t.turn().Notes) > 0 {
		return "", errors.New("a scheduled task cannot end a wish of the owner's; say in your report how it was settled")
	}
	view, err := t.do(ctx, args)
	if err != nil {
		return "", t.explain(err)
	}
	data, err := json.Marshal(view)
	return string(data), err
}

func (t selfTool) explain(err error) error {
	switch {
	case errors.Is(err, selfchange.ErrNoKeeper):
		return errors.New("this installation has no recovery service yet, so Kami's program cannot be changed from a chat. The owner gets it with ./install.sh --update in the folder where Kami is installed. The skill kami-developer says what is possible until then")
	case errors.Is(err, selfchange.ErrUnknown):
		return errors.New("there is no change with this id; use list")
	}
	return err
}

func (t selfTool) do(ctx context.Context, args selfToolArgs) (any, error) {
	var change selfchange.Change
	var err error
	next := ""
	switch args.Action {
	case "list":
		return t.list(ctx), nil
	case "status":
		change, err = t.desk.Get(args.ID)
	case "ask":
		change, err = t.desk.ask(ctx, args.Text, t.chat, t.desk.app(ctx, t.chat))
		next = "It is looked into in the chat Improve Kami. Say so here in one short line."
	case "propose":
		change, err = t.desk.Propose(ctx, args.ID, args.Title, "", args.Text, args.Apps...)
		next = "The owner sees the card and decides with its button. Do not repeat the plan. You hear of it when something needs you."
		if status, problem := t.desk.keeper.Status(ctx); problem == nil {
			next = strings.TrimSpace(next + " " + shortOfRoom(status))
		}
	case "settle":
		change, err = t.desk.Settle(args.ID, args.Text)
	}
	if err != nil {
		return nil, err
	}
	if err := t.desk.correct(ctx, change, args.Correction); err != nil {
		return nil, fmt.Errorf("this is saved, but the chat that asked did not get the correction: %w", err)
	}
	return struct {
		selfRow
		Next string `json:"next,omitempty"`
	}{t.row(change, nil), next}, nil
}

// selfRow is what the model needs to know of a change.
type selfRow struct {
	ID      string `json:"id"`
	Title   string `json:"title,omitempty"`
	Request string `json:"request,omitempty"`
	State   string `json:"state"`
	Reason  string `json:"reason,omitempty"`
	On      bool   `json:"on,omitempty"`
	Result  string `json:"result,omitempty"`
	Shows   string `json:"shows,omitempty"` // once it is made
}

func (t selfTool) row(c selfchange.Change, on []string) selfRow {
	row := selfRow{ID: c.ID, Title: c.Title, Request: cutText(c.Request, 1000), State: c.State, Reason: cutText(c.Reason, 1000), On: slices.Contains(on, c.ID), Result: cutText(c.Said, 2000)}
	if len(c.Files) > 0 {
		row.Shows = c.WhereItShows()
	}
	return row
}

// shortOfRoom is empty if the next change can be built.
func shortOfRoom(status protocol.Status) string {
	if status.Room == nil || status.Room.Free >= status.Room.Needed {
		return ""
	}
	return fmt.Sprintf("Docker's disk has %.1f GB free. A change needs about %d GB and room for a copy of the user's data, so it cannot be built now. Tell the user this before they press the button. The skill kami-developer says how to make room.", float64(status.Room.Free)/(1<<30), status.Room.Needed>>30)
}

func (t selfTool) list(ctx context.Context) any {
	view := struct {
		Possible bool      `json:"possible"`
		Problem  string    `json:"problem,omitempty"`
		Running  string    `json:"running_version,omitempty"`
		Going    bool      `json:"goes_back_unless_kept,omitempty"`
		Room     string    `json:"room,omitempty"`
		Changes  []selfRow `json:"changes"`
	}{Changes: []selfRow{}}
	status, err := t.desk.keeper.Status(ctx)
	var on []string
	if err != nil {
		view.Problem = t.explain(err).Error()
	} else {
		view.Possible, view.Running, view.Going, on = true, status.Running, status.Waiting != nil, t.desk.On(status)
		view.Room = shortOfRoom(status)
	}
	for _, change := range slices.Backward(t.desk.List()) {
		if len(view.Changes) == 40 {
			break
		}
		view.Changes = append(view.Changes, t.row(change, on))
	}
	return view
}
