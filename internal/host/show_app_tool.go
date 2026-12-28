package host

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"

	"github.com/google/uuid"
	"kami/harness/agent"
	"kami/internal/apps"
)

type showAppTool struct {
	store *apps.Store
}

func (showAppTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "show_app", Description: "Show a published App in this conversation. An App with a widget in its kami.json runs right there: the owner uses it in the chat, and what they choose can come back as their message. An App without one appears as a small picture that opens it. Use this after updating an App, when the user asks to see it, and when an App with a widget is the easiest way for the user to choose, fill in or look at something. input is what the widget shows, as any JSON up to 16 KB, such as {\"day\":\"Friday\"}; larger things belong in the App's records and input names them. app inspect shows the App's widget with an example of the input it takes. A new App needs it only when its card, which came with app create, is no longer near: that card turns into the App by itself. Do not present an HTML file as a substitute.", Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string","format":"uuid"},"input":{"description":"For the App's widget. Any JSON."}}}`)}
}

type showAppArguments struct {
	ID    string          `json:"id"`
	Input json.RawMessage `json:"input,omitempty"`
}

func (showAppTool) Validate(raw json.RawMessage) error {
	var args showAppArguments
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&args) != nil || d.Decode(new(any)) != io.EOF || uuid.Validate(args.ID) != nil {
		return apps.ErrInvalid
	}
	if len(args.Input) > apps.MaxInputBytes {
		return fmt.Errorf("input is over 16 KB: keep the data in the App's records and name it in input")
	}
	return nil
}
func (t showAppTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	text, _, err := t.ExecutePresented(ctx, raw)
	return text, err
}
func (t showAppTool) ExecutePresented(ctx context.Context, raw json.RawMessage) (string, json.RawMessage, error) {
	if err := t.Validate(raw); err != nil {
		return "", nil, err
	}
	var args showAppArguments
	_ = json.Unmarshal(raw, &args)
	app, err := t.store.Get(ctx, args.ID)
	if err != nil {
		return "", nil, err
	}
	if !app.Published {
		return "", nil, fmt.Errorf("publish the App before showing it")
	}
	look, err := t.store.Presentation(ctx, app.ID)
	if err != nil {
		return "", nil, err
	}
	shown := "Shown App \"" + app.Title + "\" (" + app.ID + ") "
	switch {
	case look != nil && look.Widget != nil:
		shown += "as a widget in this conversation. The owner can use it there."
	case args.Input != nil:
		args.Input = nil
		shown += "as a picture in this conversation; clicking it opens the App. It has no widget, so the input was not used."
	default:
		shown += "as a picture in this conversation. Clicking it opens the App."
	}
	meta, err := json.Marshal(map[string]any{"app": args})
	return shown, meta, err
}
