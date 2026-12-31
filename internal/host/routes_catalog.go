package host

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"kami/harness/clock"
	"kami/harness/tools"
	"kami/internal/accountsettings"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/modelsettings"
	"kami/internal/sessionmeta"
)

// RouteOption is one harness a chat can use, with what clients and agents need to choose
// it. Both read the same list, built here; it never holds a credential.
type RouteOption struct {
	ID     string                `json:"id"`
	Route  accountsettings.Route `json:"route"`
	Engine string                `json:"engine"`
	Label  string                `json:"label"`
	// Vendor receives the chat's context when this route runs a turn.
	Vendor string `json:"vendor"`
	// Allowed is false when the owner excluded the vendor or its billing.
	Allowed bool `json:"allowed"`
	// Billing is "subscription", "api" or "unknown"; Charges says whether a turn can cost money.
	Billing string `json:"billing"`
	Plan    string `json:"plan,omitempty"`
	Charges bool   `json:"charges"`
	// Health is "ready" or why not: "used_up", "signed_out", "turned_off", "not_installed",
	// "model_unavailable", "unconfigured".
	Health       string                 `json:"health"`
	Why          string                 `json:"why,omitempty"`
	ResetsAt     time.Time              `json:"resetsAt,omitzero"`
	Quota        []driver.Window        `json:"quota,omitempty"`
	QuotaKnown   bool                   `json:"quotaKnown"`
	ObservedAt   time.Time              `json:"observedAt,omitzero"`
	Version      string                 `json:"version,omitempty"`
	Models       []RouteModel           `json:"models,omitempty"`
	Capabilities cliagents.Capabilities `json:"capabilities"`
	// Rank orders eligible routes, from 1; zero for one that cannot be used now.
	Rank    int      `json:"rank"`
	Reasons []string `json:"reasons,omitempty"`
}

type RouteModel struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
	// Resolved is the exact model that an alias such as "default" or "opus" means now.
	Resolved string   `json:"resolved,omitempty"`
	Efforts  []string `json:"efforts,omitempty"`
	Default  bool     `json:"default,omitempty"`
}

// RoutesView is the answer of GET /v1/agents/routes and of the agents' list_routes tool.
type RoutesView struct {
	Preferences  accountsettings.Preferences `json:"preferences"`
	Default      accountsettings.Route       `json:"default"`
	Automatic    bool                        `json:"automatic"`
	Fixed        bool                        `json:"fixed"`
	Alternatives []accountsettings.Route     `json:"alternatives"`
	// Chat is set when the view is for one chat.
	Chat *ChatRoute `json:"chat,omitempty"`
	// Options are ranked: eligible ones first, in the order Kami would use them.
	Options []RouteOption `json:"options"`
}

// ChatRoute is the preferred and the actual route of one chat.
type ChatRoute struct {
	ID        string                `json:"id"`
	Preferred accountsettings.Route `json:"preferred"`
	Active    string                `json:"active"`
	Reason    string                `json:"reason,omitempty"`
	Pending   string                `json:"pending,omitempty"`
	// Questions are those the chat's harness asked the owner and that wait for an answer.
	Questions []ChatQuestion `json:"questions,omitempty"`
}

// routesCatalog projects the model settings and the CLI accounts into one list.
type routesCatalog struct {
	settings *accountsettings.Store
	agents   func() *hostCLIAgents
	metadata *sessionmeta.Store
	now      func() time.Time
	// cli replaces the accounts of agents, in tests.
	cli func() []cliagents.Choice
}

func (c *routesCatalog) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return clock.Now()
}

// View builds the list. chat may be empty.
func (c *routesCatalog) View(chat string) RoutesView {
	var binding *sessionmeta.Binding
	if chat != "" && c.metadata != nil {
		if record, err := c.metadata.Read(chat); err == nil {
			binding = record.Binding
		}
	}
	return routesView(c.settings.Snapshot(), c.settings.ModelSnapshot().Catalog, c.cliChoices(), chat, binding)
}

func routesView(data accountsettings.Data, catalog modelsettings.Catalog, choices []cliagents.Choice, chat string, binding *sessionmeta.Binding) RoutesView {
	routes := data.Routes
	view := RoutesView{Preferences: routes.Preferences, Default: routes.Default, Automatic: routes.Automatic, Fixed: routes.Fixed,
		Alternatives: append([]accountsettings.Route{}, routes.Alternatives...)}
	view.Options = append(nativeOptions(catalog), cliRouteOptions(choices)...)
	for i := range view.Options {
		allow(&view.Options[i], routes.Preferences)
	}
	rankRoutes(view.Options, routes)
	if chat != "" {
		cr := &ChatRoute{ID: chat, Preferred: data.ChatRoute(chat), Active: accountsettings.Route{}.Key()}
		if binding != nil {
			cr.Reason, cr.Pending = binding.Reason, binding.Pending
			if binding.Active != "" {
				cr.Active = binding.Active
			}
		}
		view.Chat = cr
	}
	return view
}

func (c *routesCatalog) cliChoices() []cliagents.Choice {
	if c.cli != nil {
		return c.cli()
	}
	h := (*hostCLIAgents)(nil)
	if c.agents != nil {
		h = c.agents()
	}
	if h == nil {
		return nil
	}
	accounts, err := h.Manager.Accounts.Status()
	if err != nil {
		return nil
	}
	state, err := h.Manager.Accounts.Installs.Store.Read()
	if err != nil {
		return nil
	}
	return cliagents.Choices(accounts, state.Installed, false, c.clock())
}

func cliRouteOptions(choices []cliagents.Choice) []RouteOption {
	out := make([]RouteOption, 0, len(choices))
	for _, choice := range choices {
		option := RouteOption{ID: "cli:" + choice.Account, Engine: accountsettings.CLIEngine,
			Route: accountsettings.Route{Engine: accountsettings.CLIEngine, CLI: string(choice.CLI), Account: choice.Account},
			Label: choice.Label, Vendor: choice.Vendor, Billing: choice.Billing, Plan: choice.Plan, Charges: choice.Charges, Health: choice.Health, Why: choice.Why,
			ResetsAt: choice.ResetsAt, Quota: choice.Quota, QuotaKnown: choice.QuotaKnown, ObservedAt: choice.ObservedAt, Version: choice.Version, Capabilities: choice.Capabilities}
		for _, m := range choice.Models {
			option.Models = append(option.Models, RouteModel{ID: m.ID, Name: m.Name, Resolved: m.Resolved, Efforts: m.Efforts, Default: m.Default})
		}
		out = append(out, option)
	}
	return out
}

// nativeOptions are the endpoints of the model settings. Their quotas are unknown.
func nativeOptions(catalog modelsettings.Catalog) []RouteOption {
	ids := make([]string, 0, len(catalog.Endpoints))
	for id := range catalog.Endpoints {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	// The default endpoint comes first, as the model settings show it.
	if at := slices.Index(ids, catalog.DefaultEndpointID); at > 0 {
		ids = append([]string{ids[at]}, slices.Delete(ids, at, at+1)...)
	}
	out := []RouteOption{}
	for _, id := range ids {
		endpoint := catalog.Endpoints[id]
		option := RouteOption{ID: "native:" + id, Engine: accountsettings.NativeEngine, Route: accountsettings.Route{Engine: accountsettings.NativeEngine, Endpoint: id},
			Label: "Kami (" + cmp.Or(endpoint.Name, id) + ")", Vendor: nativeVendor(endpoint), Billing: "api", Charges: true, Health: "ready",
			Capabilities: cliagents.Capabilities{
				Transport: cliagents.Features{Images: cliagents.Supported, Files: cliagents.Supported, Tools: cliagents.Supported, Interaction: cliagents.Supported, Resume: cliagents.Supported, Effort: cliagents.Supported},
				Model:     cliagents.Features{Images: cliagents.Unknown, Files: cliagents.Supported, Tools: cliagents.Supported, Interaction: cliagents.Supported, Resume: cliagents.Supported, Effort: cliagents.Unknown}}}
		if endpoint.AuthType == modelsettings.OAuthAuth {
			option.Billing, option.Charges, option.Plan = "subscription", false, "ChatGPT"
		}
		for i, model := range endpoint.Models {
			option.Models = append(option.Models, RouteModel{ID: model, Default: i == 0})
		}
		if len(endpoint.Models) == 0 {
			option.Health, option.Why = "unconfigured", "has no model"
		} else if _, err := catalog.Resolve(modelsettings.Selection{EndpointID: id, ModelID: endpoint.Models[0]}); err != nil {
			option.Health, option.Why = "unconfigured", "is not signed in or has no key"
			if endpoint.AuthType == modelsettings.OAuthAuth {
				option.Health = "signed_out"
			}
		}
		out = append(out, option)
	}
	return out
}

func nativeVendor(endpoint modelsettings.Endpoint) string {
	switch {
	case endpoint.Provider == modelsettings.OpenAIProvider, strings.Contains(endpoint.BaseURL, "openai.com"):
		return "openai"
	case endpoint.Protocol == modelsettings.AnthropicMessages, strings.Contains(endpoint.BaseURL, "anthropic.com"):
		return "anthropic"
	case strings.Contains(endpoint.BaseURL, "googleapis.com"):
		return "google"
	}
	return "other"
}

// allow applies the owner's exclusions and spending choice.
func allow(option *RouteOption, prefs accountsettings.Preferences) {
	option.Allowed = true
	for _, excluded := range prefs.Excluded {
		if excluded == option.Vendor || excluded == option.Route.Endpoint || excluded == option.Route.Account {
			option.Allowed = false
			option.Reasons = append(option.Reasons, "the owner excluded "+excluded)
		}
	}
	if prefs.Cost == "subscription_only" && option.Charges {
		option.Allowed = false
		option.Reasons = append(option.Reasons, "can incur API charges, which the owner turned off")
	}
}

// rankRoutes orders the options: usable ones first. The owner's alternatives come in
// their order; otherwise subscriptions come before API charges, then native before CLI at
// equal cost, since native turns need no process. The owner's own order breaks ties.
func rankRoutes(options []RouteOption, routes accountsettings.Routes) {
	position := func(o RouteOption) int {
		for i, alternative := range append([]accountsettings.Route{routes.Default}, routes.Alternatives...) {
			if i == 0 && alternative.IsZero() {
				continue
			}
			if matchesRoute(o, alternative) {
				return i
			}
		}
		if len(routes.Alternatives) > 0 {
			return 1 << 20 // not permitted as a fallback
		}
		return 1 << 10
	}
	cost := func(o RouteOption) int {
		switch {
		case routes.Preferences.Cost == "lowest" && o.Billing == "subscription":
			return 0
		case o.Billing == "subscription":
			return 0
		case o.Billing == "unknown":
			return 1
		}
		return 2
	}
	order := make(map[string]int, len(options))
	for i, o := range options {
		order[o.ID] = i
	}
	slices.SortStableFunc(options, func(a, b RouteOption) int {
		usableA, usableB := a.Allowed && a.Health == "ready", b.Allowed && b.Health == "ready"
		if usableA != usableB {
			if usableA {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(position(a), position(b)), cmp.Compare(cost(a), cost(b)), cmp.Compare(order[a.ID], order[b.ID]))
	})
	rank := 0
	for i := range options {
		o := &options[i]
		if !o.Allowed || o.Health != "ready" {
			if o.Why != "" {
				o.Reasons = append(o.Reasons, strings.TrimPrefix(o.Why, "is "))
			}
			continue
		}
		rank++
		o.Rank = rank
		switch p := position(*o); {
		case p == 0 && !routes.Default.IsZero():
			o.Reasons = append(o.Reasons, "the owner's default")
		case p < 1<<10:
			o.Reasons = append(o.Reasons, fmt.Sprintf("permitted fallback %d", p))
		}
		if o.Billing == "subscription" {
			o.Reasons = append(o.Reasons, "subscription")
		} else if o.Charges {
			o.Reasons = append(o.Reasons, "can incur API charges")
		}
		if left, ok := quotaLeft(o.Quota); ok {
			o.Reasons = append(o.Reasons, fmt.Sprintf("%.0f%% of its quota left", left))
		}
	}
}

func quotaLeft(windows []driver.Window) (float64, bool) {
	left, known := 100.0, false
	for _, w := range windows {
		if 100-w.UsedPercent < left {
			left = 100 - w.UsedPercent
		}
		known = true
	}
	return max(left, 0), known
}

// matchesRoute tells whether an option is the route the owner named. A route without an
// account matches every account of its CLI; one without an endpoint every endpoint.
func matchesRoute(o RouteOption, r accountsettings.Route) bool {
	switch {
	case r.Auto():
		return false
	case r.Native():
		return o.Engine == accountsettings.NativeEngine && (r.Endpoint == "" || r.Endpoint == o.Route.Endpoint)
	}
	return o.Engine == accountsettings.CLIEngine && (r.Account == "" || r.Account == o.Route.Account) && (r.CLI == "" || r.CLI == o.Route.CLI)
}

// Eligible returns the usable options for a preferred route, in the order to try them:
// the route itself first, then the permitted fallbacks unless the owner fixed it.
func (v RoutesView) Eligible(preferred accountsettings.Route, fixed bool) []RouteOption {
	var first, rest []RouteOption
	for _, o := range v.Options {
		if o.Rank == 0 {
			continue
		}
		if !preferred.Auto() && matchesRoute(o, preferred) {
			first = append(first, o)
		} else if !fixed || preferred.Auto() {
			rest = append(rest, o)
		}
	}
	return append(first, rest...)
}

// list answers the agents' list_routes tool for a chat.
func (c *routesCatalog) list(chat string) func(context.Context, tools.RouteFilter) (any, error) {
	return func(_ context.Context, f tools.RouteFilter) (any, error) {
		return c.View(chat).Filter(f.Engine, f.Vendor, f.Needs, !f.All), nil
	}
}

// Short is the ranked list for the instructions: IDs and reasons, a few lines.
func (v RoutesView) Short(most int) string {
	var out strings.Builder
	n := 0
	for _, o := range v.Options {
		if o.Rank == 0 || n == most {
			continue
		}
		n++
		fmt.Fprintf(&out, "%d. %s (%s)", o.Rank, o.ID, o.Label)
		if len(o.Reasons) > 0 {
			out.WriteString(": " + strings.Join(o.Reasons, ", "))
		}
		out.WriteString("\n")
	}
	return out.String()
}

// Filter keeps the options that match a query of the agents' list_routes tool.
func (v RoutesView) Filter(engine, vendor, needs string, usableOnly bool) RoutesView {
	kept := []RouteOption{}
	for _, o := range v.Options {
		if engine != "" && o.Engine != engine || vendor != "" && o.Vendor != vendor || usableOnly && o.Rank == 0 {
			continue
		}
		if needs != "" && !supports(o.Capabilities, needs) {
			continue
		}
		kept = append(kept, o)
	}
	v.Options = kept
	return v
}

// supports needs both the transport and the model; unknown model support passes only
// when no verified option exists, which the caller sees from Capabilities.
func supports(c cliagents.Capabilities, need string) bool {
	pick := func(f cliagents.Features) cliagents.Support {
		switch need {
		case "images":
			return f.Images
		case "files":
			return f.Files
		case "tools":
			return f.Tools
		case "interaction":
			return f.Interaction
		case "resume":
			return f.Resume
		case "effort":
			return f.Effort
		}
		return cliagents.Unknown
	}
	return pick(c.Transport) == cliagents.Supported && pick(c.Model) != cliagents.Unsupported
}
