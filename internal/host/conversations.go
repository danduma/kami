package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/clock"
	sessionformat "kami/harness/session"
	harnesstools "kami/harness/tools"
	"kami/internal/accountsettings"
	"kami/internal/cliagents/driver"
	"kami/internal/engineadapters/cliagent"
	"kami/internal/hostruntime"
	"kami/internal/httpapi"
	"kami/internal/inputattachments"
	"kami/internal/modeldata"
	"kami/internal/modelsettings"
	"kami/internal/sessionmeta"
	"kami/thirdparty/llm"
)

// hostConversations connects each chat with the harness that runs its turns: the native
// runtime or a signed-in CLI. Kami keeps the chat, memory, permissions, files and jobs;
// one harness runs each turn, with no second model in between.
type hostConversations struct {
	settings  *accountsettings.Store
	metadata  *sessionmeta.Store
	agents    func() *hostCLIAgents
	models    *hostModels
	catalog   *routesCatalog
	publish   func(string, any)
	workspace func(string) string
	// handoff builds the context of a harness that takes over a chat. May be nil.
	handoff func(ctx context.Context, chat string, prior []agent.Message) (string, error)
	// engine is the CLI engine, for tests; otherwise that of agents.
	engine hostruntime.ConversationEngine
	// recovery hears of route changes and of turns that found no route. May be nil.
	recovery *routeRecovery

	// chatTools holds, by chat, the chat's own tools for the CLI that runs it:
	// func(context.Context, agentpreset.Selection) []agent.Tool.
	chatTools sync.Map
	// questions keeps the questions that CLI harnesses asked the owner.
	questions *chatQuestions

	mu    sync.Mutex
	chats map[string]*hostruntime.CLIConversation
	// choices are the model and effort of the next turn of each, by the same key.
	choices map[string]enginebridge.AgentChoice
}

// sessionTools are the chat tools of a CLI session that runs a chat.
func (c *hostConversations) sessionTools(ctx context.Context, session cliagent.ToolSession, selection agentpreset.Selection) []agent.Tool {
	chat := session.Options.Chat
	var out []agent.Tool
	if tools, ok := c.chatTools.Load(chat); ok {
		out = tools.(func(context.Context, agentpreset.Selection) []agent.Tool)(ctx, selection)
	} else {
		out = []agent.Tool{harnesstools.RouteCatalog{List: c.catalog.list(chat)}}
	}
	if c.questions != nil {
		out = append(out, askOwner{questions: c.questions, chat: chat, run: session.Run.Handle})
	}
	return out
}

func newHostConversations(settings *accountsettings.Store, metadata *sessionmeta.Store, agents func() *hostCLIAgents, models *hostModels, publish func(string, any), workspace func(string) string) *hostConversations {
	c := &hostConversations{settings: settings, metadata: metadata, agents: agents, models: models, publish: publish, workspace: workspace,
		catalog: &routesCatalog{settings: settings, agents: agents, metadata: metadata}, chats: map[string]*hostruntime.CLIConversation{}, choices: map[string]enginebridge.AgentChoice{}}
	c.handoff = c.handoffContext
	c.recovery = &routeRecovery{}
	return c
}

// routeProvider marks the model route of a chat that a route of the owner runs.
const routeProvider = "route"

// turnModel is the model of a chat's next turn. A chat without a route of its own keeps
// the native model as before, unless that cannot work and the owner allows fallbacks.
func (c *hostConversations) turnModel(chat string, native func() (agent.TurnModel, error)) (agent.TurnModel, error) {
	data := c.settings.Snapshot()
	preferred := data.ChatRoute(chat)
	if preferred.IsZero() {
		model, err := native()
		if err == nil || data.Routes.Fixed || !c.hasEligibleCLI(chat) {
			return model, err
		}
	}
	return agent.TurnModel{Model: &routedTurns{c: c, chat: chat, native: native}, Route: agent.ModelRoute{Provider: routeProvider, Model: preferred.Key(), ReasoningEffort: preferred.Effort}}, nil
}

// backgroundTurnModel is for work without the owner, such as the background Agent and
// scheduled tasks: their native coordinator stays, and only when it cannot work does a one-off
// CLI session do the turn, under the same grants.
func (c *hostConversations) backgroundTurnModel(chat string, native func() (agent.TurnModel, error)) (agent.TurnModel, error) {
	model, err := native()
	if err == nil || c.settings.Snapshot().Routes.Fixed || !c.hasEligibleCLI(chat) {
		return model, err
	}
	return agent.TurnModel{Model: &routedTurns{c: c, chat: chat, native: native, oneOff: true}, Route: agent.ModelRoute{Provider: routeProvider, Model: "auto"}}, nil
}

func (c *hostConversations) hasEligibleCLI(chat string) bool {
	for _, o := range c.catalog.View(chat).Options {
		if o.Rank > 0 && o.Engine == accountsettings.CLIEngine {
			return true
		}
	}
	return false
}

// ready tells whether a new chat or a message can be admitted without a native model.
func (c *hostConversations) ready(chat string) bool {
	data := c.settings.Snapshot()
	route := data.ChatRoute(chat)
	if chat == "" || route.IsZero() {
		route = data.Routes.Default
		if data.Routes.Automatic {
			route = accountsettings.Route{Engine: accountsettings.AutoEngine}
		}
	}
	if route.IsZero() && data.Routes.Fixed {
		return false
	}
	return len(c.catalog.View(chat).Eligible(route, data.Routes.Fixed)) > 0
}

func (c *hostConversations) cliEngine() hostruntime.ConversationEngine {
	if c.engine != nil {
		return c.engine
	}
	if h := c.agents(); h != nil && h.Engine != nil {
		return h.Engine
	}
	return nil
}

// cliConversation is the CLI harness of a chat for one account. It is kept, so that a
// chat's turns do not run on two sessions of the same account.
func (c *hostConversations) cliConversation(chat string, option RouteOption, preferred accountsettings.Route, oneOff bool) (*hostruntime.CLIConversation, error) {
	engine := c.cliEngine()
	if engine == nil {
		return nil, enginebridge.NewError(driver.Unavailable, "the coding agents are unavailable")
	}
	key := option.Route.Key()
	if oneOff {
		key += "/one-off"
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	choice := enginebridge.AgentChoice{CLI: option.Route.CLI, Account: option.Route.Account}
	if preferred.Engine == accountsettings.CLIEngine && (preferred.CLI == "" || preferred.CLI == option.Route.CLI) {
		choice.Model, choice.Effort = preferred.Model, preferred.Effort
	}
	// The conversation is kept, but the owner can choose another model for each turn.
	c.choices[chat+"|"+key] = choice
	if conversation := c.chats[chat+"|"+key]; conversation != nil {
		return conversation, nil
	}
	conversation := &hostruntime.CLIConversation{Chat: chat, Route: key, Engine: engine, State: hostruntime.MetadataState{Store: c.metadata},
		Resource: inputattachments.ImageRef, Retire: c.retire,
		Options: func(context.Context) (enginebridge.SessionOptions, error) {
			workspace := ""
			if c.workspace != nil {
				workspace = c.workspace(chat)
			}
			c.mu.Lock()
			choice := c.choices[chat+"|"+key]
			c.mu.Unlock()
			return enginebridge.SessionOptions{Chat: chat, Scope: chatScope(chat), Workspace: workspace, Agent: choice, OneOff: oneOff}, nil
		}, OneOff: oneOff}
	if c.handoff != nil {
		conversation.Handoff = func(ctx context.Context, prior []agent.Message) (string, error) { return c.handoff(ctx, chat, prior) }
	}
	c.chats[chat+"|"+key] = conversation
	return conversation, nil
}

// chatScope owns the CLI sessions of a chat, which go when it is deleted.
func chatScope(chat string) string { return "chat:" + chat }

// chatDeleted removes the CLI sessions, route and resumable state of a deleted chat.
// Repeating it repeats what did not work.
func (c *hostConversations) chatDeleted(chat string) error {
	c.forget(chat)
	var errs []error
	if h := c.agents(); h != nil && h.Engine != nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		errs = append(errs, h.Engine.DeleteScope(ctx, chatScope(chat)))
	}
	errs = append(errs, c.settings.ForgetChatRoutes(context.Background(), []string{chat}))
	return errors.Join(errs...)
}

// forget drops what is kept of deleted chats.
func (c *hostConversations) forget(chats ...string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for key := range c.chats {
		for _, chat := range chats {
			if strings.HasPrefix(key, chat+"|") {
				delete(c.chats, key)
				delete(c.choices, key)
			}
		}
	}
}

// routedTurns runs a turn on the first route that works: the chat's preferred route, then
// the owner's permitted fallbacks. A failure that a different account or harness can get
// past moves the turn on; others end it as before.
type routedTurns struct {
	c      *hostConversations
	chat   string
	native func() (agent.TurnModel, error)
	oneOff bool
}

var _ agent.StreamingModel = (*routedTurns)(nil)

func (r *routedTurns) Complete(ctx context.Context, messages []agent.Message, tools []agent.ToolSpec) (modeldata.AssistantMessage, error) {
	// Calls that are not turns go to the native model if there is one, else nowhere.
	if model, err := r.native(); err == nil {
		return model.Model.Complete(agent.WithModelRoute(ctx, model.Route), messages, tools)
	}
	if agent.ModelCallOptionsFromContext(ctx).Purpose == "compaction" {
		text := hostruntime.RecentTurns(messages, 24<<10)
		return modeldata.AssistantMessage{Content: text, OutputBlocks: []modeldata.AssistantOutputBlock{{Type: "text", Text: text}}}, nil
	}
	return modeldata.AssistantMessage{}, hostruntime.ErrAuxiliaryCall
}

// NoRoute says that no harness could run a turn, and why each could not.
type NoRoute struct {
	Reasons  []string
	ResetsAt time.Time
}

func (e *NoRoute) Error() string {
	text := "No harness can answer now: " + strings.Join(e.Reasons, "; ") + "."
	if !e.ResetsAt.IsZero() {
		text += " The first quota resets at " + ownerTime(e.ResetsAt) + "."
	}
	return text + " Kami will go on when an account is signed in again, a quota resets, or you choose another route."
}

func (r *routedTurns) StreamChunks(ctx context.Context, messages []agent.Message, tools []agent.ToolSpec, sink agent.ModelStreamSink) (modeldata.AssistantMessage, error) {
	data := r.c.settings.Snapshot()
	preferred := data.ChatRoute(r.chat)
	fixed := data.Routes.Fixed
	view := r.c.catalog.View(r.chat)
	candidates := view.Eligible(preferred, fixed)
	if preferred.IsZero() {
		// The chat's own native model comes first, with its model settings.
		candidates = append([]RouteOption{{ID: "native:", Engine: accountsettings.NativeEngine, Label: "Kami", Health: "ready", Rank: 1}}, withoutNative(candidates)...)
	}
	failure := &NoRoute{}
	for _, option := range view.Options {
		if option.Rank == 0 && matchesRoute(option, preferred) && option.Why != "" {
			failure.Reasons = append(failure.Reasons, option.Label+" "+option.Why)
			if !option.ResetsAt.IsZero() && (failure.ResetsAt.IsZero() || option.ResetsAt.Before(failure.ResetsAt)) {
				failure.ResetsAt = option.ResetsAt
			}
		}
	}
	offset := 0
	for attempt, option := range candidates {
		started := false
		base := offset
		shifted := func(chunk agent.ModelStreamChunk) error {
			started = true
			if index, ok := chunk["index"].(int); ok {
				chunk["index"] = index + base
			}
			return sink(chunk)
		}
		response, err := r.run(ctx, option, preferred, messages, tools, shifted)
		offset += 1000
		if err == nil {
			r.c.settle(r.chat, option, attempt > 0, failure.Reasons)
			return response, nil
		}
		if ctx.Err() != nil || !recoverableRoute(err) {
			return response, err
		}
		why := describeRouteFailure(err)
		failure.Reasons = append(failure.Reasons, option.Label+" "+why)
		var bridge *enginebridge.Error
		if errors.As(err, &bridge) && !bridge.ResetsAt.IsZero() && (failure.ResetsAt.IsZero() || bridge.ResetsAt.Before(failure.ResetsAt)) {
			failure.ResetsAt = bridge.ResetsAt
		}
		slog.Info("move a chat turn to another route", "chat", r.chat, "from", option.ID, "reason", why, "started", started)
		if started {
			// What the failed harness did may have had effects; the next one is told.
			messages = append(messages, agent.Message{Role: "user", Content: "Kami: the previous harness stopped in the middle of this turn (" + why + "). Before repeating anything that has effects outside this chat, such as a sent message or a booking, check whether it already happened."})
		}
	}
	if len(failure.Reasons) == 0 {
		failure.Reasons = []string{"no route is set up or permitted"}
	}
	if r.c.recovery != nil {
		r.c.recovery.waiting(r.chat, failure)
	}
	return modeldata.AssistantMessage{}, failure
}

func withoutNative(options []RouteOption) []RouteOption {
	out := options[:0:0]
	for _, o := range options {
		if o.Engine != accountsettings.NativeEngine {
			out = append(out, o)
		}
	}
	return out
}

// run asks one route for the turn.
func (r *routedTurns) run(ctx context.Context, option RouteOption, preferred accountsettings.Route, messages []agent.Message, tools []agent.ToolSpec, sink agent.ModelStreamSink) (modeldata.AssistantMessage, error) {
	if option.Engine == accountsettings.NativeEngine {
		var model agent.TurnModel
		var err error
		if option.Route.Endpoint == "" {
			model, err = r.native()
		} else {
			route := agent.ModelRoute{Provider: option.Route.Endpoint, Model: preferred.Model, ReasoningEffort: preferred.Effort}
			if route.Model == "" && len(option.Models) > 0 {
				route.Model = option.Models[0].ID
			}
			model.Route = route
			model.Model, err = r.c.models.selected(ctx, route)
		}
		if err != nil {
			return modeldata.AssistantMessage{}, err
		}
		ctx = agent.WithModelRoute(ctx, model.Route)
		if streaming, ok := model.Model.(agent.StreamingModel); ok {
			return streaming.StreamChunks(ctx, messages, tools, sink)
		}
		return model.Model.Complete(ctx, messages, tools)
	}
	conversation, err := r.c.cliConversation(r.chat, option, preferred, r.oneOff)
	if err != nil {
		return modeldata.AssistantMessage{}, err
	}
	return conversation.StreamChunks(ctx, messages, tools, sink)
}

// settle records the route that answered, and tells clients when it changed.
func (c *hostConversations) settle(chat string, option RouteOption, moved bool, reasons []string) {
	key := option.Route.Key()
	if option.Engine == accountsettings.NativeEngine && option.Route.Endpoint == "" {
		key = accountsettings.Route{}.Key()
	}
	reason := ""
	if moved {
		reason = strings.Join(reasons, "; ")
	}
	changed := false
	err := c.metadata.UpdateBinding(chat, func(b *sessionmeta.Binding) error {
		changed = b.Active != key || b.Reason != reason || b.Pending != ""
		b.Active, b.Reason, b.Pending = key, reason, ""
		return nil
	})
	if err != nil {
		slog.Warn("record the route of a chat", "chat", chat, "error", err)
		return
	}
	if changed && c.publish != nil {
		c.publish("chat.route.changed", map[string]any{"chat": chat, "active": key, "label": option.Label, "reason": reason, "at": clock.Now()})
	}
	if c.recovery != nil {
		c.recovery.answered(chat)
	}
}

// recoverableRoute tells whether another account or harness can get past a failure.
func recoverableRoute(err error) bool {
	if errors.Is(err, modelsettings.ErrUnconfigured) || errors.Is(err, modelsettings.ErrUnavailable) || errors.Is(err, hostruntime.ErrAuxiliaryCall) {
		return true
	}
	var model *llm.ModelError
	if errors.As(err, &model) {
		switch model.Code {
		case llm.ModelErrorAuthenticationFailed, llm.ModelErrorPermissionDenied, llm.ModelErrorModelNotFound, llm.ModelErrorBillingOrQuotaExhausted:
			return true
		}
		return false
	}
	switch enginebridge.Code(err) {
	case driver.QuotaUsedUp, driver.SignInNeeded, driver.ModelUnavailable, driver.Unavailable, driver.SessionMissing:
		return true
	}
	return false
}

func describeRouteFailure(err error) string {
	switch {
	case errors.Is(err, modelsettings.ErrUnconfigured):
		return "has no model set up"
	case errors.Is(err, modelsettings.ErrUnavailable):
		return "is not available"
	}
	var model *llm.ModelError
	if errors.As(err, &model) {
		switch model.Code {
		case llm.ModelErrorAuthenticationFailed, llm.ModelErrorPermissionDenied:
			return "needs signing in again"
		case llm.ModelErrorBillingOrQuotaExhausted:
			return "is out of quota or credit"
		case llm.ModelErrorModelNotFound:
			return "does not offer the model"
		}
	}
	switch enginebridge.Code(err) {
	case driver.QuotaUsedUp:
		return "is used up"
	case driver.SignInNeeded:
		return "needs signing in again"
	case driver.ModelUnavailable:
		return "does not offer the model"
	case driver.Unavailable:
		return "is unavailable"
	}
	return fmt.Sprint(err)
}

// routesHTTP serves the owner's choices of harness.
func (c *hostConversations) routesHTTP(native *hostruntime.NativeHost) httpapi.RoutesOptions {
	return httpapi.RoutesOptions{
		View: func(chat string) any {
			view := c.catalog.View(chat)
			if view.Chat != nil && c.questions != nil {
				view.Chat.Questions = c.questions.Pending(chat)
			}
			return view
		},
		Answer: func(ctx context.Context, chat, id, answer string) error {
			if c.questions == nil {
				return errNoQuestion
			}
			for _, question := range c.questions.Pending(chat) {
				if question.ID == id {
					_, err := c.questions.Answer(ctx, id, answer)
					return err
				}
			}
			return httpapi.ErrNoAgentChat
		},
		Save: func(ctx context.Context, routes accountsettings.Routes) error {
			return c.settings.Update(ctx, func(d *accountsettings.Data) error {
				routes.Chats = d.Routes.Chats
				d.Routes = routes
				return nil
			})
		},
		SaveChat: func(ctx context.Context, chat string, route accountsettings.Route) error {
			if record, err := c.metadata.Read(chat); err != nil || record.OwnerScope != "personal" {
				return httpapi.ErrNoAgentChat
			}
			if native != nil && native.ReadSessionHeader != nil {
				if _, err := native.ReadSessionHeader(ctx, chat); err != nil {
					return httpapi.ErrNoAgentChat
				}
			}
			if err := c.settings.SetChatRoute(ctx, chat, route); err != nil {
				return err
			}
			// A running turn finishes on its harness; the next one uses the new route.
			pending := ""
			if native != nil {
				if runtime, open := native.Session(chat); open && runtime.OpenTurn() != 0 {
					pending = route.Key()
				}
			}
			err := c.metadata.UpdateBinding(chat, func(b *sessionmeta.Binding) error { b.Pending = pending; return nil })
			if c.publish != nil {
				c.publish("chat.route.changed", map[string]any{"chat": chat, "preferred": route, "pending": pending, "at": clock.Now()})
			}
			return err
		},
	}
}

// turnEnded withdraws the questions of a turn that the owner stopped.
func (c *hostConversations) turnEnded(chat string, events []sessionformat.Event) {
	if c.questions == nil {
		return
	}
	for _, event := range events {
		var end struct {
			Reason struct {
				Kind   string
				Reason struct{ Kind string }
			}
		}
		if event.Type == "turn/end" && json.Unmarshal(event.Data, &end) == nil && end.Reason.Kind == "aborted" && end.Reason.Reason.Kind == "user" {
			if err := c.questions.Withdraw(chat, false); err != nil {
				slog.Warn("withdraw the questions of a stopped turn", "chat", chat, "error", err)
			}
		}
	}
}
