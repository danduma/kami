package host

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAgentGuideFollowsUpdatesUntilTheOwnerChangesIt(t *testing.T) {
	home := t.TempDir()
	file := filepath.Join(home, "skills", agentGuideSkill, "SKILL.md")
	if err := seedAgentGuide(home); err != nil {
		t.Fatal(err)
	}
	came := agentGuide(home)
	for _, want := range []string{"# Choosing an agent and model", "Opus", "Astra", "Neon", "`spare`", "agents_status", "preference"} {
		if !strings.Contains(came, want) {
			t.Errorf("the guide does not mention %s", want)
		}
	}
	if strings.Contains(came, "description:") {
		t.Error("the head of the skill is in the instructions")
	}
	// The prompt and the tool name the section by its title.
	if !strings.HasPrefix(came, "# Choosing an agent and model\n") || !strings.Contains(kamiPrompt, `"Choosing an agent and model"`) {
		t.Error("the instructions do not lead to the guide")
	}

	if err := os.WriteFile(file, []byte("---\nname: choosing-agents\ndescription: Mine.\n---\n\nAlways Codex.\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := seedAgentGuide(home); err != nil {
		t.Fatal(err)
	}
	if got := agentGuide(home); got != "Always Codex." {
		t.Errorf("the owner's guide became %q", got)
	}
	if err := os.WriteFile(file, []byte(strings.Repeat("ä", agentGuideMost)), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := agentGuide(home); len(got) > agentGuideMost || !strings.HasSuffix(got, "ä") {
		t.Errorf("a guide of %d bytes", len(got))
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if agentGuide(home) != came {
		t.Error("without a file, the guide that Kami came with is gone")
	}
}
