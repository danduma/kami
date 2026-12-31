package host

import (
	"context"
	"kami/harness/agentpreset"
	"kami/internal/proactive"
)

// everydayTools are what most answers and background runs use. All others are loaded when
// they are needed; see NativeLoop.SetEverydayTools. Keep it short.
var everydayTools = []string{
	"memory", "session_search", "connected_search", "connected_read", "web_search", "web_fetch", "readfile", "skill", "subagent",
	"stay_quiet", "message_owner", "background_progress",
	"generateimage", // The adapter names the images of a chat only for this tool.
}

func standardPresetDefinition() agentpreset.Definition {
	return agentpreset.Definition{
		ID: agentpreset.Standard, Name: "Standard",
		LocalTools: []string{"app"},
		Persona: agentpreset.PersonaSpec{Suffix: `When you give a price, time or other figure that you have not looked up in this conversation, say that it is an estimate.

When you give work to a CLI agent through subagent, let Kami choose an available one, including OpenCode, unless the user or task requires a specific one. For App work, use the app tool to find or create the project. Give design and code to subagent with the App's projectPath as cwd. The agent uses app-builder, checks the result and publishes code changes. Look up, add and change records yourself with the app tool. A new App has a card in the chat from the moment you create it, which turns into the App by itself, so create it right away and then delegate the work. Show other published results with show_app; do not substitute an HTML file delivery.`},
	}
}

// One registry serves ordinary and background Agents inside this user Host.
// The background id remains available only through its internal activation path.
func newHostPresetRegistry(extras ...func() agentpreset.Catalog) *agentpreset.Registry {
	r := agentpreset.New(agentpreset.Standard, func(_ context.Context, d agentpreset.Definition) error {
		catalog := agentpreset.Catalog{Sources: []agentpreset.SourceRef{"builtin:tools", "builtin:files", "builtin:skills", "builtin:filesystem-skills", "builtin:memory", "builtin:session-search", "builtin:time", "builtin:persona"}, LocalTools: []string{"app"}, Tools: map[string]agentpreset.SourceRef{}}
		for _, name := range []string{"readfile", "writefile", "editfile", "listfiles", "glob", "grep", "shellexecute", "job_output", "job_list", "job_kill", "skill", "present", "app", "plugin", "company", "program", "topics", "chat_theme", "change_kami", "propose_lesson", "show_app", "show_map", "show_card", "readimage", "web_search", "web_fetch", "memory", "session_search", "todowrite", "askuserquestion", "ask_user_question", "subagent", "send_message", "interrupt_agent", "list_agents", "read_agent", "agents_status", "list_routes", "agent_account", "agent_cli", "scheduled_tasks"} {
			source := agentpreset.BuiltinToolSource(name)
			catalog.Tools[name] = source
			catalog.Sources = append(catalog.Sources, source)
		}
		for _, extra := range extras {
			c := extra()
			catalog.Sources = append(catalog.Sources, c.Sources...)
			catalog.LocalTools = append(catalog.LocalTools, c.LocalTools...)
			for name, source := range c.Tools {
				catalog.Tools[name] = source
			}
		}
		return catalog.Check(d)
	})
	background := proactive.PresetDefinition()
	// Preserve the background personal Agent's existing App access.
	background.LocalTools = append(background.LocalTools, "app")
	for _, definition := range []agentpreset.Definition{standardPresetDefinition(), background, checkerPresetDefinition(), reflectionPresetDefinition()} {
		if _, err := r.Register(definition); err != nil {
			panic(err)
		}
	}
	return r
}
