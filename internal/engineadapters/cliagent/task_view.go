package cliagent

import (
	"context"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/enginebridge"
	"kami/internal/cliagents"
	"kami/internal/durablefs"
)

// View is what the task service shows of a session.
type View struct {
	Picked     *cliagents.Picked // nil until its first message is about to be sent
	Effort     string
	Runs       []RunView // in the order in which they were asked for
	Questions  []enginebridge.Interaction
	Background int
	Helpers    []string // that still work for it
	Untold     bool     // Notify has not accepted all news yet
	Messages   []string // the last ones, with the names of tools
	Steps      []string // every tool that it started, written as in RunView.Step; only with messages
	Found      int      // results of its web searches, as far as its CLI tells
}

type RunView struct {
	Ref      enginebridge.RunRef
	At       time.Time
	Ended    time.Time // zero while it goes on, and for runs that ended before this was kept
	State    enginebridge.RunState
	Stopping bool   // somebody asked to stop it
	Step     string // the last tool that it started
	Answer   string // the agent's own last message, without what the engine adds in Output
	Output   *enginebridge.FinalOutput
	Peer     *Peer // the agent that asked for it, if one did
	// Source is the SourceRef of its message, and empty for what the engine asked for itself.
	Source string
	Turn   string   // the CLI's own turn, which messages that joined it share
	Steps  []string // every tool that it started, written as Step; only with messages
}

// View returns a copy with up to the given number of messages.
func (e *Engine) View(ctx context.Context, ref enginebridge.SessionRef, messages int) (View, error) {
	raw, err := e.Resume(ctx, ref)
	if err != nil {
		return View{}, err
	}
	s := raw.(*session)
	s.mu.Lock()
	defer s.mu.Unlock()
	view := View{Picked: copyJSON(s.data.Picked), Effort: s.data.Effort, Background: s.data.Background, Helpers: slices.Clone(s.data.Helpers)}
	view.Untold = slices.ContainsFunc(s.data.Notices, func(n noticeState) bool { return !n.Accepted })
	for _, r := range s.data.Runs {
		run := RunView{Ref: s.runRef(r), At: r.At, Ended: r.Ended, State: copyJSON(r.State), Stopping: r.Cancelled, Answer: r.Text, Peer: copyJSON(r.Peer), Source: r.Source, Turn: r.Turn}
		if messages > 0 {
			run.Steps = slices.Clone(r.Tools)
		}
		if len(r.Tools) > 0 {
			run.Step = r.Tools[len(r.Tools)-1]
		}
		if r.State.ResultAvailable {
			output := copyJSON(r.Output)
			run.Output = &output
		}
		view.Runs = append(view.Runs, run)
	}
	for _, question := range s.data.Questions {
		view.Questions = append(view.Questions, copyJSON(question))
	}
	slices.SortFunc(view.Questions, func(a, b enginebridge.Interaction) int { return strings.Compare(a.ID, b.ID) })
	transcript := s.data.Transcript
	view.Messages = slices.Clone(transcript[max(0, len(transcript)-messages):])
	view.Found = s.data.Found
	if messages > 0 {
		for _, entry := range transcript {
			if tool, is := strings.CutPrefix(entry, "Tool: "); is {
				label, text, _ := strings.Cut(tool, " ")
				view.Steps = append(view.Steps, label+": "+text)
			}
		}
	}
	return view, nil
}

// SessionFiles returns the folder in which the caller can leave files for the CLI, also
// before the first message.
func (e *Engine) SessionFiles(ctx context.Context, ref enginebridge.SessionRef) (string, error) {
	raw, err := e.Resume(ctx, ref)
	if err != nil {
		return "", err
	}
	files := filepath.Join(raw.(*session).folder(), "files")
	return files, durablefs.EnsureDirectory(files)
}
