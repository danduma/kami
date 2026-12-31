package host

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"kami/enginebridge"
	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/harness/sessionsearch"
	"kami/harness/tools"
	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/channels"
	"kami/internal/connectors"
	"kami/internal/engineadapters/cliagent"
	"kami/internal/mcpclient"
	"kami/internal/programs"
	"kami/internal/scheduled"
)

// cliToolSource binds the existing implementations to the task's originating
// conversation. Channel grants and enabled tools are read again for every call.
type cliToolSource struct {
	root       string
	channels   *channels.Service
	connectors *connectors.Service
	apps       *apps.Store
	making     *pluginMaker
	firm       *companyDesk
	maps       *mapDesk
	programs   *programs.Service
	memory     *memory.Folder
	// forget asks the owner before the memory tool forgets something.
	forget    func(ctx context.Context, origin approvals.Origin, path string, phrases []string) (any, error)
	history   *sessionsearch.Index
	scheduled *scheduled.Tasks
	presets   *agentpreset.Registry
	plugins   agent.ToolSource
	mcp       *mcpclient.Manager
	did       *activityLog // nil in tests
	search    tools.WebSearcher
	fetch     tools.WebFetcher
	// background tells whether a parent is the background Agent, whose tasks ask the owner
	// in the main chat.
	background func(string) bool
	mainOrigin func() approvals.Origin
	approvals  taskApprovals
	// presented hears of the files that an agent handed over for a chat of the owner.
	presented func(chat, folder string, files []sessionformat.PresentedFile)
	// chatTurn is the open turn of a chat, or 0, so that what a CLI that runs the chat
	// asks to approve is withdrawn with that turn. May be nil.
	chatTurn func(chat string) uint64
	mu       sync.Mutex
	scopes   map[string]*mcpclient.Scope
}

func (s *cliToolSource) scope(ctx context.Context, task cliagent.ToolSession) (connectors.Scope, agentpreset.Selection, error) {
	options := task.Options
	scope := connectors.Scope{All: true, Workspace: options.Workspace, ReadOnly: options.ReadOnly, Unattended: true,
		Origin: approvals.Origin{Chat: options.Parent, Task: task.Session.Handle}}
	var selection agentpreset.Selection
	approval := s.approvals.ofTask(task.Session.Handle)
	if options.Channel != "" {
		ch, err := s.channels.Channel(options.Channel)
		if err != nil {
			return scope, selection, err
		}
		scope = channelScope(ch, options.Workspace)
		scope.Unattended = true
		scope.Origin = approvals.Origin{Chat: options.Parent, Task: task.Session.Handle}
		scope.ReadOnly = scope.ReadOnly || options.ReadOnly
		if ch.Owner {
			binding, err := s.presets.Resolve(ctx, agentpreset.Standard)
			if err != nil {
				return scope, selection, err
			}
			selection = binding.Definition().Tools
		} else {
			selection = channelPresetDefinition(ch, s.channels.Business()).Tools
		}
	} else if s.background != nil && s.background(originChat(options)) {
		scope.Origin = s.mainOrigin()
		scope.Origin.Task, scope.Origin.Note = task.Session.Handle, backgroundNote
		s.approvals.holdBackground(&scope, approval)
		binding, err := s.presets.Resolve(ctx, agentpreset.Standard)
		if err != nil {
			return scope, selection, err
		}
		selection = binding.Definition().Tools
	} else if options.Chat != "" {
		// The session runs the chat itself: the owner is there, and what it asks to
		// approve belongs to the chat, as for the native runtime.
		scope.Unattended, scope.Brief = false, true
		scope.Origin = approvals.Origin{Chat: options.Chat}
		if s.chatTurn != nil {
			if turn := s.chatTurn(options.Chat); turn != 0 {
				scope.Origin.Task = turnTask(turn)
			}
		}
		header, err := findHostSession(ctx, s.root, options.Chat)
		if err != nil {
			return scope, selection, err
		}
		binding, err := s.presets.Resolve(ctx, header.AgentPreset)
		if err != nil {
			return scope, selection, err
		}
		selection = binding.Definition().Tools
	} else if options.Parent != "" {
		header, err := findHostSession(ctx, s.root, options.Parent)
		if err != nil {
			return scope, selection, err
		}
		binding, err := s.presets.Resolve(ctx, header.AgentPreset)
		if err != nil {
			return scope, selection, err
		}
		selection = binding.Definition().Tools
	}
	s.approvals.hold(&scope, approval)
	return scope, selection, nil
}

func (s *cliToolSource) tools(ctx context.Context, task cliagent.ToolSession) ([]agent.Tool, agentpreset.Selection, error) {
	scope, selection, err := s.scope(ctx, task)
	if err != nil {
		return nil, selection, err
	}
	workspace := task.Options.Workspace
	var available []agent.Tool
	if s.search != nil {
		available = append(available, tools.WebSearch{Searcher: s.search, SpillWorkdir: task.FilesDir})
	}
	if s.fetch != nil {
		available = append(available, tools.WebFetch{Fetcher: s.fetch, SpillWorkdir: task.FilesDir})
	}
	present := tools.Present{Workspace: workspace, CWD: func() string { return workspace }}
	// A job of an app works in its temporary folder, which goes when the job ends.
	if s.presented != nil && task.Options.Channel == "" && workspace != task.FilesDir {
		present.Presented = func(files []sessionformat.PresentedFile) { s.presented(originChat(task.Options), workspace, files) }
	}
	available = append(available, present)
	if s.connectors != nil {
		for _, tool := range s.connectors.Tools(scope) {
			if task.Options.Channel != "" {
				tool = cliScopedConnectionTool{Tool: tool}
			}
			available = append(available, tool)
		}
	}
	if s.channels != nil {
		if scope.All {
			available = append(available, s.channels.HeldOwnerTools(scope.Origin, true)...)
		} else {
			for _, tool := range s.channels.ChannelTools(task.Options.Channel) {
				available = append(available, cliScopedConnectionTool{Tool: tool})
			}
		}
	}
	// Only non-owner channels exclude personal plugins, as in channelHosts.
	if scope.All && s.plugins != nil {
		info := agent.ToolSourceInfo{SessionID: task.Session.Handle, CWD: workspace}
		contributed, e := s.plugins(agent.WithToolSourceInfo(ctx, info), task.Session.Handle)
		if e != nil {
			return nil, selection, e
		}
		available = append(available, contributed...)
	}
	if s.memory != nil {
		notes := tools.NativeMemory{Folder: s.memory, Shared: !scope.All, Source: func(context.Context) memory.Source {
			source := memory.Source{By: "cli/" + task.Session.Handle, Resource: "kami-session:" + originChat(task.Options), Calendar: s.calendar(scope)}
			if !scope.All && s.channels != nil {
				source.Person = s.channels.Asking(task.Options.Channel)
			}
			return source
		}}
		if s.forget != nil {
			notes.Forget = func(ctx context.Context, path string, phrases []string) (any, error) {
				return s.forget(ctx, scope.Origin, path, phrases)
			}
		}
		available = append(available, notes)
	}
	if s.history != nil {
		available = append(available, tools.NativeSessionSearch{Index: s.history, SessionID: originChat(task.Options)})
	}
	if s.scheduled != nil {
		// Workers may look at scheduled tasks; changing them stays with whoever runs a chat.
		available = append(available, tools.ScheduledTasks{Tasks: s.scheduled, SessionID: originChat(task.Options), ReadOnly: task.Options.Chat == "", CWD: workspace})
	}
	if s.apps != nil {
		available = append(available, appTool{store: s.apps, fileRoot: workspace, origin: func() approvals.Origin { return scope.Origin }}, showAppTool{store: s.apps})
		// A worker has no chat with the owner: it reports where the places are.
		if s.maps != nil && task.Options.Chat != "" {
			available = append(available, showMapTool{desk: s.maps})
		}
	}
	if s.making != nil && scope.All {
		available = append(available, pluginTool{maker: s.making, scope: func(context.Context) connectors.Scope { return scope }})
	}
	if s.firm != nil && scope.All {
		available = append(available, companyTool{desk: s.firm, scope: func(context.Context) connectors.Scope { return scope }, author: "agent", folder: workspace})
	}
	if s.programs != nil && scope.All {
		available = append(available, programTool{programs: s.programs, scope: func(context.Context) connectors.Scope { return scope }})
	}
	if s.mcp != nil {
		s.mu.Lock()
		if s.scopes == nil {
			s.scopes = map[string]*mcpclient.Scope{}
		}
		extension := s.scopes[task.Session.Handle]
		if extension == nil {
			extension = s.mcp.NewGuardedScope(func(ctx context.Context, server string, tool mcpclient.ToolDefinition, args json.RawMessage) error {
				current, _, err := s.scope(ctx, task)
				if err != nil {
					return fmt.Errorf("resolve task scope: %w", err)
				}
				return s.mcp.Guard(current.Origin, s.connectors.Guard(current))(ctx, server, tool, args)
			}).OnCalled(s.did.called(func(ctx context.Context) approvals.Origin {
				current, _, err := s.scope(ctx, task)
				if err != nil {
					return approvals.Origin{Chat: originChat(task.Options), Task: task.Session.Handle}
				}
				return current.Origin
			}))
			s.scopes[task.Session.Handle] = extension
		}
		s.mu.Unlock()
		contributed, e := extension.Tools(ctx, task.Session.Handle)
		if e != nil {
			return nil, selection, e
		}
		available = append(available, contributed...)
	}
	return available, selection, nil
}

// originChat is the chat that a session works in or for.
func originChat(o enginebridge.SessionOptions) string {
	if o.Chat != "" {
		return o.Chat
	}
	return o.Parent
}

// selection is what an agent may use of the tools that Kami offers.
func (s *cliToolSource) selection(ctx context.Context, task cliagent.ToolSession) (agentpreset.Selection, error) {
	_, selection, err := s.scope(ctx, task)
	return selection, err
}

func (s *cliToolSource) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, scope := range s.scopes {
		scope.Close()
		delete(s.scopes, id)
	}
}

// Channel and connector tools enforce the channel's own scope. They are local
// capabilities, as in channelHosts, rather than owner tools.
type cliScopedConnectionTool struct{ agent.Tool }

func (cliScopedConnectionTool) ContributionSource() string { return "builtin:tools" }

func (s *cliToolSource) calendar(scope connectors.Scope) memory.Calendar {
	if s.connectors == nil {
		return nil
	}
	return s.connectors.Calendar(scope)
}
