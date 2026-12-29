package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"kami/harness/agent"
	"kami/internal/connectors"
	"kami/internal/programs"
)

// programTool lets the owner's agents offer the programs that can run beside Kami.
type programTool struct {
	programs *programs.Service
	scope    func(context.Context) connectors.Scope
}

type programArgs struct {
	Operation string `json:"operation"`
	ID        string `json:"id"`
	Email     string `json:"email"`
	Fresh     bool   `json:"fresh"`
	DeleteAll bool   `json:"deleteAll"`
	Reason    string `json:"reason"`
}

func (programTool) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "program", Description: "Larger open-source programs that run beside Kami on its own server, each with data of its own: a mailing program, a full CRM, an invoicing program. Offer one when the ready Apps of the company are too small for what the user needs, or when they ask for it; the skill running-a-business says when. " +
		"list shows each with its version, licence, what it takes here, whether it runs, its address, its first account and its copies. install puts it before the owner as a card, also for an update to the listed version; Kami then sets it up, connects itself to it if the program allows that, and reports in this chat. Ask for email first if needsEmail is set and it was never installed. fresh begins without the data of an earlier installation. remove asks the owner too: it keeps a last copy, unless deleteAll is set. start, stop and copy work at once; stop only if the user asked for it. " +
		"Passwords are on the page Connectors and never here. A program that is not on the list cannot be installed this way; connect its hosted version with a plugin instead, or tell the user what it needs.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["operation"],"properties":{"operation":{"type":"string","enum":["list","install","remove","start","stop","copy"]},"id":{"type":"string","description":"From list"},"email":{"type":"string","description":"For the first account, if the program needs one"},"fresh":{"type":"boolean"},"deleteAll":{"type":"boolean","description":"Remove also every copy of its data"},"reason":{"type":"string","description":"For install and remove: one sentence for the owner's card"}}}`)}
}

func (t programTool) arguments(raw json.RawMessage) (programArgs, error) {
	var a programArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&a); err != nil {
		return a, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return a, errors.New("unexpected text after the arguments")
	}
	switch a.Operation {
	case "list":
	case "install", "remove", "start", "stop", "copy":
		if a.ID == "" {
			return a, errors.New("give the id of the program, from list")
		}
	default:
		return a, fmt.Errorf("unknown operation %q", a.Operation)
	}
	return a, nil
}

func (t programTool) Validate(raw json.RawMessage) error { _, err := t.arguments(raw); return err }

func (t programTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	a, err := t.arguments(raw)
	if err != nil {
		return "", err
	}
	scope := t.scope(ctx)
	if scope.ReadOnly && a.Operation != "list" {
		return "", errors.New("here you may only look things up")
	}
	var out any = map[string]bool{"done": true}
	switch a.Operation {
	case "list":
		out = t.programs.List(ctx)
	case "install":
		_, err = t.programs.Ask(ctx, scope.Origin, a.ID, a.Reason, programs.Wish{Email: a.Email, Fresh: a.Fresh})
		out = map[string]string{"waiting": scope.Origin.WaitText()}
	case "remove":
		_, err = t.programs.AskRemove(ctx, scope.Origin, a.ID, a.Reason, a.DeleteAll)
		out = map[string]string{"waiting": scope.Origin.WaitText()}
	case "start", "stop":
		err = t.programs.Turn(ctx, a.ID, a.Operation == "start")
	case "copy":
		err = t.programs.Copy(ctx, a.ID)
	}
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(out)
	return string(data), err
}
