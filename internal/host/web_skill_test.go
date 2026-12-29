package host

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestKamiAndItsAgentsKnowHowToFindThings(t *testing.T) {
	home, agents := t.TempDir(), t.TempDir()
	if err := seedWebSkill(home, agents); err != nil {
		t.Fatal(err)
	}
	for _, parent := range []string{home, agents} {
		text, err := os.ReadFile(filepath.Join(parent, "skills", webSkill, "SKILL.md"))
		if err != nil || !strings.HasPrefix(string(text), "---\nname: "+webSkill+"\n") {
			t.Fatalf("%q %v", text, err)
		}
	}
	if !strings.Contains(kamiPrompt, "`"+webSkill+"`") {
		t.Error("the instructions do not lead to the skill")
	}
}
