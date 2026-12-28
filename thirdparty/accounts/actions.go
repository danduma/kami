package accounts

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
)

// Action is something that a plugin can do in an account, such as making an invoice.
type Action struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	About string `json:"about"`
	// Input is the JSON schema of what it takes, an object.
	Input json.RawMessage `json:"input,omitempty"`
	// Reads says that it only looks something up. Kami refuses its changes.
	Reads bool `json:"reads,omitempty"`
	// Undo says that the owner can take its effect back, so that it needs no approval
	// where they allow changes. The Connectors page and the card of an update name it.
	Undo bool `json:"undo,omitempty"`
	// Repeats says that the owner may allow it for every run of a scheduled task instead of
	// each time. It is never for something that pays or deletes.
	Repeats bool `json:"repeats,omitempty"`
	// Shows are the fields that the owner sees before they allow it, in this order.
	Shows []ShownField `json:"shows,omitempty"`
	// Message names the fields of an action that sends a message, so that the owner can
	// edit the text where they allow it.
	Message *MessageFields `json:"message,omitempty"`

	schema *jsonschema.Schema
}

type ShownField struct {
	Field string `json:"field"`
	Label string `json:"label"`
}

// MessageFields are names of fields in the input.
type MessageFields struct {
	To   string `json:"to"`
	Text string `json:"text"`
}

var actionID = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,40}$`)

type noSchemaFiles struct{}

func (noSchemaFiles) Load(address string) (any, error) {
	return nil, fmt.Errorf("a schema cannot load %s", address)
}

func (a *Action) prepare() error {
	if !actionID.MatchString(a.ID) || a.Name == "" || a.About == "" {
		return fmt.Errorf("action %q: id, name and about are needed, and the id is lower-case letters, digits, _ and -", a.ID)
	}
	if len(a.Input) == 0 {
		a.Input = json.RawMessage(`{"type":"object","additionalProperties":false}`)
	}
	declaration, err := jsonschema.UnmarshalJSON(bytes.NewReader(a.Input))
	if err != nil {
		return fmt.Errorf("action %q: input: %w", a.ID, err)
	}
	root, _ := declaration.(map[string]any)
	if root["type"] != "object" {
		return fmt.Errorf(`action %q: input has to be a JSON schema with "type": "object"`, a.ID)
	}
	fields, _ := root["properties"].(map[string]any)
	names := []string{}
	for _, shown := range a.Shows {
		names = append(names, shown.Field)
	}
	if a.Message != nil {
		names = append(names, a.Message.To, a.Message.Text)
	}
	for _, name := range names {
		if _, ok := fields[name]; !ok {
			return fmt.Errorf("action %q shows %q, which is not in its input", a.ID, name)
		}
	}
	const at = "https://plugins.invalid/action.json"
	compiler := jsonschema.NewCompiler()
	compiler.DefaultDraft(jsonschema.Draft2020)
	compiler.UseLoader(noSchemaFiles{})
	if err := compiler.AddResource(at, declaration); err != nil {
		return fmt.Errorf("action %q: input: %w", a.ID, err)
	}
	if a.schema, err = compiler.Compile(at); err != nil {
		return fmt.Errorf("action %q: input: %w", a.ID, err)
	}
	return nil
}

// Check tells what is wrong with an input.
func (a Action) Check(input json.RawMessage) error {
	value, err := jsonschema.UnmarshalJSON(bytes.NewReader(input))
	if err != nil {
		return err
	}
	err = a.schema.Validate(value)
	var wrong *jsonschema.ValidationError
	if !errors.As(err, &wrong) {
		return err
	}
	problems := []string{}
	var walk func(*jsonschema.ValidationError)
	walk = func(e *jsonschema.ValidationError) {
		for _, cause := range e.Causes {
			walk(cause)
		}
		if len(e.Causes) > 0 {
			return
		}
		where := strings.Join(e.InstanceLocation, ".")
		switch k := e.ErrorKind.(type) {
		case *kind.Required:
			problems = append(problems, strings.TrimSpace(where+" needs "+strings.Join(k.Missing, ", ")))
		case *kind.AdditionalProperties:
			problems = append(problems, strings.TrimSpace(where+" does not know "+strings.Join(k.Properties, ", ")))
		default:
			text := e.Error()
			if _, after, ok := strings.Cut(text, "': "); ok {
				text = after
			}
			problems = append(problems, strings.TrimSpace(where+" "+strings.TrimPrefix(text, "- ")))
		}
	}
	walk(wrong)
	return fmt.Errorf("the input of %s: %s", a.ID, strings.Join(problems, "; "))
}

func (s Service) Action(id string) (Action, bool) {
	for _, a := range s.Actions {
		if a.ID == id {
			return a, true
		}
	}
	return Action{}, false
}

// Run is how one action goes.
type Run struct {
	// Trial ends the action at the first request that changes something, before it is
	// sent. So an owner can see what they are asked to allow.
	Trial bool
	First *Request // the first one that changes something, also when it was sent
	// Shown is what the program looked up for the owner before that, such as the name
	// that belongs to a number.
	Shown []Shown
	// Sent counts the requests that changed something or may have done so.
	Sent int

	mu sync.Mutex
}

// Shown is one line on the card of an action.
type Shown struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

var errTrial = errors.New("this is only a trial, so nothing is changed")

// Act runs an action. The caller has made sure that the owner allows it.
func (s Service) Act(ctx context.Context, c *Client, a Action, input json.RawMessage, run *Run) (json.RawMessage, error) {
	if s.act == nil {
		return nil, fmt.Errorf("%s has no actions", s.Name)
	}
	if err := a.Check(input); err != nil {
		return nil, err
	}
	return s.act(ctx, c, a, input, run)
}

func (p program) act(ctx context.Context, c *Client, a Action, input json.RawMessage, run *Run) (json.RawMessage, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	out, err := p.run(ctx, Job{"act", map[string]any{"action": a.ID, "input": input, "values": c.open()}}, func(ctx context.Context, call string, raw json.RawMessage) (any, error) {
		if call == "show" {
			var line Shown
			if err := json.Unmarshal(raw, &line); err != nil {
				return nil, err
			}
			run.mu.Lock()
			defer run.mu.Unlock()
			run.Shown = append(run.Shown, line)
			return true, nil
		}
		if call != "fetch" {
			return nil, fmt.Errorf("unknown call %q", call)
		}
		return p.fetch(ctx, c, raw, nil, nil, func(in Request) (func(int), error) {
			if a.Reads {
				return nil, fmt.Errorf("the action %s says that it only reads, but %s %s changes something", a.ID, in.Method, in.URL)
			}
			run.mu.Lock()
			defer run.mu.Unlock()
			if run.Trial {
				if run.First == nil {
					run.First = &in
				}
				cancel()
				return nil, errTrial
			}
			if run.First == nil {
				run.First = &in
			}
			run.Sent++
			return func(status int) {
				if status >= 400 && status < 500 && status != 408 { // The service refused it.
					run.mu.Lock()
					run.Sent--
					run.mu.Unlock()
				}
			}, nil
		})
	})
	run.mu.Lock()
	defer run.mu.Unlock()
	if run.Trial && run.First != nil {
		return nil, nil
	}
	return out, err
}

// Unplug takes the service of a plugin away.
func Unplug(id string) {
	pluginsMu.Lock()
	defer pluginsMu.Unlock()
	next := plugged[:0:0]
	for _, s := range plugged {
		if s.ID != id {
			next = append(next, s)
		}
	}
	plugged = next
}

// Trust lists what the owner's key and the approvals depend on, one thing on each line.
// Where a new version of a plugin has the same lines, it asks for nothing new.
func (d Description) Trust() []string {
	out := []string{}
	add := func(what string, values ...string) {
		for _, value := range values {
			out = append(out, what+": "+value)
		}
	}
	text := func(v any) string { data, _ := json.Marshal(v); return string(data) }
	add("Gets your sign-in", d.Hosts...)
	if d.Local {
		add("Gets your sign-in", "the server that you enter")
	}
	for _, f := range d.Fields {
		what := "Asks you for"
		if f.Secret {
			what = "Asks you for the secret"
		}
		line := f.Label
		if f.Default != "" {
			line += " (" + f.Default + ")"
		}
		add(what, line)
	}
	if d.OAuth != nil {
		add("Signs in with", text(d.OAuth))
	}
	if d.Session != nil {
		add("Signs in with", text(d.Session))
	}
	if len(d.Header) > 0 {
		add("Sends with each request", text(d.Header))
	}
	if len(d.Sign) > 0 {
		add("Signs in with", text(d.Sign))
	}
	if d.TokenQuery != "" {
		add("Puts your key into the address as", d.TokenQuery)
	}
	add("Counts as reading, so it never asks", d.Reads...)
	for _, r := range d.ReadsIf {
		add("Counts as reading, so it never asks", r.Path+" where "+r.Member+" is "+strings.Join(r.Values, ", "))
	}
	if d.GraphQL != "" {
		add("Counts as reading unless it is a mutation", d.GraphQL)
	}
	if d.SafeGets != nil {
		add("Counts as reading", "only "+strings.Join(d.SafeGets, ", "))
	}
	if d.MethodParameter != "" {
		add("A request can change its method with", d.MethodParameter)
	}
	for _, change := range d.Undo {
		add("Can be undone, so it goes ahead without a question", change.Method+" "+change.Path)
	}
	for _, a := range d.Actions {
		if a.Undo && !a.Reads {
			add("Can be undone, so it goes ahead without a question", a.Name)
		}
		if a.Repeats && !a.Reads && !a.Undo {
			add("Can be allowed for every run of a scheduled task", a.Name)
		}
	}
	return out
}
