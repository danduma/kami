package host

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"kami/internal/cliagents"
)

// agentGuideSkill has the rules of thumb for which agent and model gets which work. They
// change with every new model, so they are a file and not part of the program: this is the
// place to edit them for everybody.
const agentGuideSkill = "choosing-agents"

// agentGuideMost keeps a file that grew by mistake from filling every request.
const agentGuideMost = 16 << 10

//go:embed skills/choosing-agents
var agentGuideFiles embed.FS

// seedAgentGuide puts the guide among Kami's skills. It follows updates until the owner
// changes it.
func seedAgentGuide(home string) error {
	bundle, err := fs.Sub(agentGuideFiles, "skills/"+agentGuideSkill)
	if err != nil {
		return err
	}
	return seedSkillFolder(bundle, filepath.Join(home, "skills", agentGuideSkill), filepath.Join(home, ".choosing-agents-version"))
}

// agentGuide is the guide as the owner has it. If they deleted it, the one that Kami came with.
func agentGuide(home string) string {
	text, err := os.ReadFile(filepath.Join(home, "skills", agentGuideSkill, "SKILL.md"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("read how to choose an agent", "error", err)
	}
	guide := guideText(string(text))
	if guide == "" {
		text, _ = agentGuideFiles.ReadFile("skills/" + agentGuideSkill + "/SKILL.md")
		guide = guideText(string(text))
	}
	return guide
}

// guideText leaves out the head of a skill, which is for the list of skills.
func guideText(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	if rest, found := strings.CutPrefix(text, "---\n"); found {
		if _, body, closed := strings.Cut(rest, "\n---\n"); closed {
			text = body
		}
	}
	text = strings.TrimSpace(text)
	if len(text) > agentGuideMost {
		text = text[:agentGuideMost]
		for !utf8.ValidString(text) {
			text = text[:len(text)-1]
		}
	}
	return text
}

// forLeads is what an agent sees that chooses helpers: the accounts that its task may use,
// with their capacity, and the guide.
func (h *hostCLIAgents) forLeads(ctx context.Context, channel bool) (any, error) {
	accounts, err := h.Manager.Accounts.Fresh(ctx)
	if err != nil {
		return nil, err
	}
	out := struct {
		Accounts []agentAccountView `json:"accounts"`
		Guide    string             `json:"guide,omitempty"`
	}{Accounts: []agentAccountView{}}
	for _, s := range cliagents.Usable(accounts, channel) {
		out.Accounts = append(out.Accounts, accountView(s))
	}
	if h.guide != nil {
		out.Guide = h.guide()
	}
	return out, nil
}
