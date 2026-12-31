package accountsettings

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"

	"kami/internal/modelsettings"
)

// Engines that can run the turns of a chat.
const (
	NativeEngine = "native"
	CLIEngine    = "cli"
	// AutoEngine lets Kami pick the best eligible route at each turn.
	AutoEngine = "auto"
)

// Route names one harness: the native runtime with a model of the model settings, or a
// signed-in CLI account. Empty fields leave that part to Kami.
type Route struct {
	Engine   string `json:"engine"`
	Endpoint string `json:"endpoint,omitempty"` // native only
	CLI      string `json:"cli,omitempty"`      // cli only
	Account  string `json:"account,omitempty"`  // cli only; an id
	Model    string `json:"model,omitempty"`
	Effort   string `json:"effort,omitempty"`
}

// IsZero is the native route with the chat's model settings.
func (r Route) IsZero() bool { return r == Route{} }

// Auto tells whether Kami chooses.
func (r Route) Auto() bool { return r.Engine == AutoEngine }

// Native tells whether the native runtime runs the turns.
func (r Route) Native() bool { return r.Engine == "" || r.Engine == NativeEngine }

// Key identifies a route for comparison and logs. It holds no secret.
func (r Route) Key() string {
	if r.Native() {
		return strings.TrimSuffix("native:"+r.Endpoint+"/"+r.Model, "/")
	}
	if r.Auto() {
		return "auto"
	}
	key := "cli:" + r.CLI
	if r.Account != "" {
		key += "/" + r.Account
	}
	if r.Model != "" {
		key += "/" + r.Model
	}
	return key
}

// Same tells whether two routes run on the same harness and account, whatever the model.
func (r Route) Same(o Route) bool {
	if r.Native() || o.Native() || r.Auto() || o.Auto() {
		return r.Native() && o.Native() || r.Auto() && o.Auto()
	}
	return r.CLI == o.CLI && (r.Account == "" || o.Account == "" || r.Account == o.Account)
}

// Validate checks the shape of a route, not whether it can work now.
func (r Route) Validate() error {
	switch {
	case r.Native():
		if r.CLI != "" || r.Account != "" {
			return errors.New("a native route has no CLI or account")
		}
	case r.Engine == AutoEngine:
		if r.CLI != "" || r.Account != "" || r.Endpoint != "" {
			return errors.New("an automatic route names no harness")
		}
	case r.Engine == CLIEngine:
		if r.Endpoint != "" {
			return errors.New("a CLI route has no model endpoint")
		}
	default:
		return errors.New("unknown engine " + r.Engine)
	}
	if r.Native() && !modelsettings.ValidReasoningEffort(r.Effort) {
		return errors.New("invalid reasoning effort")
	}
	if len(r.Effort) > 32 || len(r.Model) > 200 {
		return errors.New("route values are too long")
	}
	return nil
}

// Preferences guide automatic choices. Zero values are Kami's defaults: subscriptions
// before API charges, balanced speed, every enabled provider allowed.
type Preferences struct {
	// Cost is "subscription" (default: use subscriptions first, then API keys), "lowest" or
	// "subscription_only", which never incurs API charges.
	Cost string `json:"cost,omitempty"`
	// Speed is "balanced" (default), "fast" or "thorough".
	Speed string `json:"speed,omitempty"`
	// Excluded providers never receive chat context: "anthropic", "openai", "google",
	// "opencode" or a native endpoint id.
	Excluded []string `json:"excluded,omitempty"`
	// Tasks maps a kind of work (coding, research, writing, images) to the route that should
	// do it, ahead of the ranked list.
	Tasks map[string]Route `json:"tasks,omitempty"`
}

// Routes are the owner's choices of harness. The preference is never changed by an outage;
// the route a chat actually uses is kept with the chat (sessionmeta.Binding).
type Routes struct {
	// Default is what new chats inherit. Zero is native.
	Default Route `json:"default,omitzero"`
	// Automatic lets Kami choose the best eligible route for each turn instead of Default.
	Automatic bool `json:"automatic,omitempty"`
	// Alternatives are permitted fallbacks in order. Empty permits every eligible route,
	// ranked by Preferences.
	Alternatives []Route `json:"alternatives,omitempty"`
	// Fixed keeps a chat on its route even when it fails, instead of continuing elsewhere.
	Fixed       bool        `json:"fixed,omitempty"`
	Preferences Preferences `json:"preferences,omitzero"`
	// Chats are overrides by chat id. A chat without one is native, so that chats made
	// before routes existed keep working as they did.
	Chats map[string]Route `json:"chats,omitempty"`
}

// OnlyOn tells whether the owner chose this account of a CLI, for new chats or for one
// chat, and wants no other to take over.
func (r Routes) OnlyOn(cli, account string) bool {
	chosen := func(route Route) bool {
		return route.Engine == CLIEngine && route.CLI == cli && (route.Account == "" || route.Account == account)
	}
	return r.Fixed && (chosen(r.Default) || slices.ContainsFunc(slices.Collect(maps.Values(r.Chats)), chosen))
}

// IsZero lets an account without routes keep its file unchanged.
func (r Routes) IsZero() bool {
	return r.Default.IsZero() && !r.Automatic && len(r.Alternatives) == 0 && !r.Fixed &&
		r.Preferences.Cost == "" && r.Preferences.Speed == "" && len(r.Preferences.Excluded) == 0 && len(r.Preferences.Tasks) == 0 && len(r.Chats) == 0
}

// ValidatePreferences checks values that clients send.
func (p Preferences) Validate() error {
	if !slices.Contains([]string{"", "subscription", "lowest", "subscription_only"}, p.Cost) {
		return errors.New("invalid cost preference")
	}
	if !slices.Contains([]string{"", "balanced", "fast", "thorough"}, p.Speed) {
		return errors.New("invalid speed preference")
	}
	for kind, route := range p.Tasks {
		if !slices.Contains([]string{"coding", "research", "writing", "images", "chat"}, kind) {
			return errors.New("unknown kind of work " + kind)
		}
		if err := route.Validate(); err != nil {
			return err
		}
	}
	return nil
}

// Validate checks everything a client can send.
func (r Routes) Validate() error {
	for _, route := range append([]Route{r.Default}, r.Alternatives...) {
		if err := route.Validate(); err != nil {
			return err
		}
	}
	for _, route := range r.Chats {
		if err := route.Validate(); err != nil {
			return err
		}
	}
	return r.Preferences.Validate()
}

// ChatRoute is the route the owner chose for a chat: its override, else native.
func (d Data) ChatRoute(chat string) Route {
	return d.Routes.Chats[chat]
}

// RouteSnapshot returns a copy of the route settings.
func (s *Store) RouteSnapshot() Routes { return s.Snapshot().Routes }

// InheritRoute gives a new chat the account default, once. A chat that has a route keeps
// it. It never touches native chats when the default is native.
func (s *Store) InheritRoute(ctx context.Context, chat string) error {
	return s.Update(ctx, func(d *Data) error {
		if _, has := d.Routes.Chats[chat]; has || d.Routes.Default.IsZero() && !d.Routes.Automatic {
			return nil
		}
		if d.Routes.Chats == nil {
			d.Routes.Chats = map[string]Route{}
		}
		route := d.Routes.Default
		if d.Routes.Automatic {
			route = Route{Engine: AutoEngine}
		}
		d.Routes.Chats[chat] = route
		return nil
	})
}

// SetChatRoute overrides one chat. A zero route returns it to native.
func (s *Store) SetChatRoute(ctx context.Context, chat string, route Route) error {
	if err := route.Validate(); err != nil {
		return err
	}
	return s.Update(ctx, func(d *Data) error {
		if route.IsZero() {
			delete(d.Routes.Chats, chat)
			return nil
		}
		if d.Routes.Chats == nil {
			d.Routes.Chats = map[string]Route{}
		}
		d.Routes.Chats[chat] = route
		return nil
	})
}

// ForgetChatRoutes removes the overrides of deleted chats.
func (s *Store) ForgetChatRoutes(ctx context.Context, chats []string) error {
	return s.Update(ctx, func(d *Data) error {
		for _, chat := range chats {
			delete(d.Routes.Chats, chat)
		}
		if len(d.Routes.Chats) == 0 {
			d.Routes.Chats = nil
		}
		return nil
	})
}
