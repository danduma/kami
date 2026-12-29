package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"slices"
	"strings"

	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/internal/mcpclient"
	mcpconfig "kami/mcp"
	"kami/thirdparty/accounts"
)

// Kinds of change that wait for the owner. Open registers their Actions.
const (
	requestKind = "connection.request"
	toolKind    = "connection.tool"
)

const maxOutcome = 8000 // characters of an answer that go into the chat

// heldRequest is everything needed to send exactly what the owner was shown. A
// file is kept with it, because the one in the workspace can change.
type heldRequest struct {
	Account   string           `json:"account"`
	Request   accounts.Request `json:"request"`
	Workspace string           `json:"workspace,omitempty"`
	SaveAs    string           `json:"saveAs,omitempty"`
	// Event is the entry of a calendar that the request is about. Lasts says that the owner can
	// allow such requests for good.
	Event *cards.Event `json:"event,omitempty"`
	Lasts bool         `json:"lasts,omitempty"`
	// About is what a Letter belongs to, Repeats its sort, and Written tells whether it is still
	// as it was written.
	About   json.RawMessage `json:"about,omitempty"`
	Repeats string          `json:"repeats,omitempty"`
	Written string          `json:"written,omitempty"`
}

type heldTool struct {
	Account string          `json:"account"`
	Tool    string          `json:"tool"`
	Args    json.RawMessage `json:"args"`
}

// heldCall tells the tool client that a call waits for the owner. A Guard can
// only answer with an error, but ToolResult says that this one is a result.
type heldCall struct{ text string }

func (h heldCall) Error() string      { return h.text }
func (h heldCall) ToolResult() string { return h.text }

func (s *Service) holds(scope Scope) bool {
	return s.options.Approvals != nil && scope.Origin.Chat != ""
}

// origin is where the requests about one connection belong, and who decides on them.
func (s Scope) origin(c Connection) approvals.Origin {
	origin := s.Origin
	origin.Connection = c.ID
	if origin.Shared != nil {
		shared := *origin.Shared
		shared.OwnerDecides = shared.Area == "" && !s.Changes[c.ID] || shared.Area != "" && shared.OwnerDecides || c.Access == ReadOnly
		origin.Shared = &shared
	}
	return origin
}

// hold saves a change for the owner to decide on, and returns what to tell the agent.
func (s *Service) hold(scope Scope, c Connection, kind, reason, detail string, payload any) (string, error) {
	return s.holdAs(scope, c, kind, "Make a change in "+c.Name, reason, detail, payload)
}

func (s *Service) holdAs(scope Scope, c Connection, kind, title, reason, detail string, payload any) (string, error) {
	data, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	origin := scope.origin(c)
	if c.Account != "" {
		title += " (" + c.Account + ")"
	}
	r, err := s.options.Approvals.Create(approvals.Draft{Kind: kind, Origin: origin,
		Card: approvals.Card{Title: title + origin.For() + "?", Reason: clip(strings.TrimSpace(reason), 500), Detail: detail, Payload: data}})
	return r.WaitText(), err
}

// holdRequest saves a request for the owner to decide on, in words that they can judge. It
// returns "" if they have allowed such a request for good, and it can be made at once.
func (s *Service) holdRequest(ctx context.Context, scope Scope, c Connection, a apiArgs, in accounts.Request) (string, error) {
	held := heldRequest{Account: c.Account, Request: in, Workspace: scope.Workspace, SaveAs: a.SaveAs}
	exact := requestDetail(a, in)
	if c.Method != website {
		client, err := s.client(c)
		if err != nil {
			return "", err
		}
		if event, ok := s.event(ctx, c, client, in); ok {
			held.Event, held.Lasts = &event, scope.lasts()
			payload, err := json.Marshal(held)
			if err != nil {
				return "", err
			}
			allowed, err := s.options.Approvals.Allows(approvals.Draft{Kind: requestKind, Origin: scope.origin(c), Card: approvals.Card{Payload: payload}})
			if err != nil || allowed {
				return "", err
			}
			return s.holdAs(scope, c, requestKind, eventTitle(event), a.Reason, inPlainWords(eventLines(event), exact), held)
		}
	}
	return s.hold(scope, c, requestKind, a.Reason, inPlainWords(plainRequest(a, in), exact), held)
}

// withdraw takes back what waits for one connection.
func (s *Service) withdraw(id, why string) error {
	if s.options.Approvals == nil {
		return nil
	}
	return s.options.Approvals.Withdraw(approvals.Origin{Connection: id}, why)
}

func notMade(err error) error { return fmt.Errorf("%w: %w", approvals.ErrNotMade, err) }

// changeable returns the connection of an allowed change, if it is still the one
// that the owner saw. Days may have passed. One that is only read is changed too, because the
// owner allowed this one change: what waited before they chose that was withdrawn.
func (s *Service) changeable(id, account string) (Connection, error) {
	c, err := s.store.connection(id)
	switch {
	case errors.Is(err, ErrNotFound):
		return c, notMade(errors.New("the connection was removed"))
	case err != nil:
		return c, notMade(err)
	case c.Account != account:
		return c, notMade(errors.New("the connection now belongs to another account"))
	}
	return c, nil
}

// sendHeld makes an allowed request.
func (s *Service) sendHeld(ctx context.Context, r approvals.Request) (string, error) {
	var held heldRequest
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return "", notMade(err)
	}
	c, err := s.changeable(r.Connection, held.Account)
	if err != nil {
		return "", err
	}
	if c.Method == website {
		return s.callWebsite(ctx, c, held.Request)
	}
	client, err := s.client(c)
	if err != nil {
		return "", notMade(err)
	}
	if err := s.reachable(c, client.Service, held.Request.URL, true); err != nil {
		return "", notMade(err)
	}
	if c.Method == App { // A sign-in that cannot be renewed shows before anything is sent.
		if _, err := s.token(ctx, c.ID, ""); err != nil {
			return "", notMade(err)
		}
	}
	if held.About != nil && s.options.Letters != nil {
		if err := s.options.Letters.Ready(ctx, held.About); err != nil {
			return "", notMade(err)
		}
	}
	out, err := client.Do(ctx, held.Request)
	if err != nil {
		var rejected *accounts.Rejected
		var network *net.OpError
		if errors.Is(err, accounts.ErrHost) || errors.As(err, &rejected) || errors.As(err, &network) && network.Op == "dial" {
			return "", notMade(err)
		}
		return "", err
	}
	if err := settled(c.Service, held.Request.URL, out.Status, out.Body); err != nil {
		text, _ := describe(out, "", "", maxAnswer)
		return "", fmt.Errorf("%w\n%s", err, clip(text, maxOutcome))
	}
	s.again(c)
	if held.About != nil && s.options.Letters != nil {
		to, text := "", ""
		if d, ok := readDraft(r); ok {
			to, text = d.draft.To, d.draft.Body
		}
		if err := s.options.Letters.Sent(context.WithoutCancel(ctx), held.About, to, text); err != nil {
			return "The mail was sent, but that could not be noted: " + err.Error(), nil
		}
		return "The mail was sent, and that is noted.", nil
	}
	text, err := describe(out, held.Workspace, held.SaveAs, maxAnswer/4)
	if err != nil {
		return "The change was made, but the answer could not be saved: " + err.Error(), nil
	}
	return clip(text, maxOutcome), nil
}

// settled says what an answer means for the change: nil when it was made,
// ErrNotMade when it was refused, and another error when that is not certain.
func settled(service, address string, status int, body []byte) error {
	switch {
	case status >= 400 && status < 500 && status != 408:
		return fmt.Errorf("%w: the service refused the request", approvals.ErrNotMade)
	case status >= 300:
		return errors.New("the service did not say whether the change was made")
	}
	var answer struct {
		OK     *bool             `json:"ok"`
		Error  json.RawMessage   `json:"error"`
		Data   json.RawMessage   `json:"data"`
		Errors []json.RawMessage `json:"errors"`
	}
	if json.Unmarshal(body, &answer) != nil {
		return nil
	}
	// These report failures with status 200.
	if service == "slack" && answer.OK != nil && !*answer.OK {
		if slices.Contains([]string{`"fatal_error"`, `"internal_error"`}, string(answer.Error)) {
			return errors.New("Slack failed while it made the change")
		}
		return fmt.Errorf("%w: Slack refused the request", approvals.ErrNotMade)
	}
	found, _ := accounts.Find(service)
	u, err := url.Parse(address)
	if err == nil && found.GraphQL != "" && u.Path == found.GraphQL && len(answer.Errors) > 0 {
		if answer.Data == nil { // Without data, GraphQL did not begin to run it.
			return fmt.Errorf("%w: the service refused the request", approvals.ErrNotMade)
		}
		return errors.New("the service reported errors, so the change may be missing or incomplete")
	}
	return nil
}

// callHeld runs an allowed tool of a tool server.
func (s *Service) callHeld(ctx context.Context, r approvals.Request) (string, error) {
	var held heldTool
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return "", notMade(err)
	}
	if _, err := s.changeable(r.Connection, held.Account); err != nil {
		return "", err
	}
	if s.options.CallTool == nil {
		return "", notMade(errors.New("tool servers are not available"))
	}
	text, err := s.options.CallTool(ctx, r.Connection, held.Tool, held.Args)
	return clip(text, maxOutcome), err
}

// Guard applies the access of a connection to the tools its service brings.
// Only a tool that the service itself calls read-only runs without permission.
func (s *Service) Guard(scope Scope) mcpclient.Guard {
	return func(ctx context.Context, server string, tool mcpclient.ToolDefinition, args json.RawMessage) error {
		c, err := s.store.connection(server)
		if errors.Is(err, ErrNotFound) {
			return nil // Another part of Kami registered this server.
		}
		if err != nil || c.Method != SignIn || tool.ReadOnly {
			return err
		}
		ask, err := s.permit(c, scope, false)
		if err != nil || !ask {
			return err
		}
		if s.holds(scope) && !scope.MarketApp && s.addedByHand(server) {
			return nil // The tool client holds it, and its approval reaches this server.
		}
		body := readableBody(args)
		detail := tool.RawName + "\n\n" + shown(body, 12000, len(body))
		if s.holds(scope) {
			text, err := s.hold(scope, c, toolKind, "", inPlainWords(append([]string{tool.RawName}, plainBody(args)...), detail), heldTool{c.Account, tool.RawName, args})
			if err != nil {
				return err
			}
			return heldCall{text}
		}
		return approve(ctx, c, scope, "", detail)
	}
}

// addedByHand reports whether a server that the owner added has the name of a
// connection, which then cannot register its own. One that is just being released
// is not configured, so its last calls still wait for the connection's approval.
func (s *Service) addedByHand(server string) bool {
	servers, ok := s.options.MCP.(interface{ RegisteredBy(name, owner string) bool })
	return ok && !servers.RegisteredBy(server, owner) && slices.ContainsFunc(s.options.MCP.ListViews(), func(view mcpconfig.ManagedServerView) bool {
		return view.Name == server && view.Configured
	})
}
