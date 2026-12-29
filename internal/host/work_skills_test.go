package host

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestKamiAndItsAgentsKnowHowToFindThingsAndRunABusiness(t *testing.T) {
	home, agents := t.TempDir(), t.TempDir()
	if err := seedWorkSkills(home, agents); err != nil {
		t.Fatal(err)
	}
	for _, parent := range []string{home, agents} {
		for _, name := range []string{webSkill, businessSkill} {
			text, err := os.ReadFile(filepath.Join(parent, "skills", name, "SKILL.md"))
			if err != nil || !strings.HasPrefix(string(text), "---\nname: "+name+"\n") {
				t.Fatalf("%q %v", text, err)
			}
			// Every page that a skill names is there.
			for _, link := range regexp.MustCompile(`\]\((references/[^)]+)\)`).FindAllStringSubmatch(string(text), -1) {
				if _, err := os.Stat(filepath.Join(parent, "skills", name, link[1])); err != nil {
					t.Error(name, err)
				}
			}
		}
	}
	for _, name := range []string{webSkill, businessSkill} {
		if !strings.Contains(kamiPrompt, "`"+name+"`") {
			t.Error("the instructions do not lead to the skill", name)
		}
	}
}
