package host

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"kami/harness/agentpreset"
	"kami/internal/board"
	"kami/internal/proactive"
)

func TestKamiPromptTakesTheNameAndPersonalityOfTheOwner(t *testing.T) {
	pages, err := board.Open(filepath.Join(t.TempDir(), "board.json"))
	if err != nil {
		t.Fatal(err)
	}
	render := func() string {
		t.Helper()
		text, err := agentpreset.Render(kamiPrompt, promptVariables(pages))
		if err != nil {
			t.Fatal(err)
		}
		return text
	}
	if text := render(); !strings.Contains(text, `Your name is "Kami"`) || !strings.Contains(text, plainPersonality) {
		t.Fatal(text)
	}
	// What the owner writes is text, also when it looks like a part of the template.
	name, personality := "Lu", "Dry humour. {{name}} and }} stay as they are."
	if err := pages.Configure(board.Settings{Name: &name, Personality: &personality}); err != nil {
		t.Fatal(err)
	}
	if text := render(); !strings.Contains(text, `Your name is "Lu"`) || !strings.Contains(text, personality) || strings.Contains(text, plainPersonality) {
		t.Fatal(text)
	}
}

// The prompt must not promise ways that Kami does not have.
func TestKamiPromptNamesOnlySkillsAndToolsThatExist(t *testing.T) {
	if foreign := regexp.MustCompile(`(?i)\b(muse|meta)\b`).FindString(kamiPrompt); foreign != "" {
		t.Errorf("the prompt speaks of %q", foreign)
	}
	catalog := newHostPresetRegistry()
	for _, quoted := range regexp.MustCompile("`([^`]+)`").FindAllStringSubmatch(kamiPrompt, -1) {
		if _, err := os.Stat(filepath.Join("skills", quoted[1], "SKILL.md")); err == nil {
			continue
		}
		definition := agentpreset.Definition{ID: "probe-" + quoted[1], Name: "Probe", Tools: agentpreset.Selection{AllowNames: &[]string{quoted[1]}}}
		if _, err := catalog.Register(definition); err != nil {
			t.Fatal(err)
		}
		if _, err := catalog.Resolve(t.Context(), definition.ID); err != nil {
			t.Errorf("%s is neither a skill nor a tool: %v", quoted[1], err)
		}
	}
}

func TestOnlyChatsUseTheKamiPrompt(t *testing.T) {
	registry := newHostPresetRegistry()
	for id, want := range map[string]bool{agentpreset.Standard: true, proactive.PresetID: false, checkerPresetID: false} {
		binding, err := registry.Resolve(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		if got := usesKamiPrompt(agentpreset.WithBinding(t.Context(), binding)); got != want {
			t.Errorf("%s: %v", id, got)
		}
	}
}

func TestKamiDeveloperFollowsUpdatesUntilTheOwnerChangesIt(t *testing.T) {
	bundled := kamiDeveloper
	t.Cleanup(func() { kamiDeveloper = bundled })
	home := filepath.Join(t.TempDir(), ".dsh")
	file := filepath.Join(home, "skills", "kami-developer", "SKILL.md")
	start := func(release string) {
		t.Helper()
		kamiDeveloper = append(bytes.Clone(bundled), release...)
		if err := seedKamiDeveloper(home, ""); err != nil {
			t.Fatal(err)
		}
	}
	holds := func(ending string) {
		t.Helper()
		if text, err := os.ReadFile(file); err != nil || !strings.HasSuffix(string(text), ending) {
			t.Fatalf("not %q: %v", ending, err)
		}
	}
	if err := os.MkdirAll(home, 0o700); err != nil {
		t.Fatal(err)
	}
	start("one")
	holds("one")
	start("two")
	holds("two")
	// A stop between the two writes does not count as a change by the owner.
	if err := os.WriteFile(file, append(bytes.Clone(bundled), "three"...), 0o600); err != nil {
		t.Fatal(err)
	}
	start("three")
	start("four")
	holds("four")
	if err := os.WriteFile(file, []byte("the owner's"), 0o600); err != nil {
		t.Fatal(err)
	}
	start("five")
	holds("the owner's")
	if err := os.RemoveAll(filepath.Dir(file)); err != nil {
		t.Fatal(err)
	}
	start("six")
	if _, err := os.Stat(file); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("a deleted skill came back", err)
	}
}
