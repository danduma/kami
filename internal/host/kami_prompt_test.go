package host

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kami/harness/agentpreset"
	"kami/harness/memory"
	"kami/internal/board"
	"kami/internal/proactive"
)

func TestKamiPromptTakesTheNameAndPersonalityOfTheOwner(t *testing.T) {
	pages, err := board.Open(filepath.Join(t.TempDir(), "board.json"))
	if err != nil {
		t.Fatal(err)
	}
	persona := &chatPersona{pages: pages}
	render := func() string {
		t.Helper()
		text, err := agentpreset.Render(kamiPrompt, persona.variables())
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
	before, first := render(), persona.begin()
	if err := pages.Configure(board.Settings{Name: &name, Personality: &personality}); err != nil {
		t.Fatal(err)
	}
	if render() != before {
		t.Fatal("the prompt changed within a turn")
	}
	if persona.begin() == first {
		t.Fatal("the next turn does not see the change")
	}
	if text := render(); !strings.Contains(text, `Your name is "Lu"`) || !strings.Contains(text, personality) || strings.Contains(text, plainPersonality) {
		t.Fatal(text)
	}
	// What was forgotten does not wait for the next turn.
	phrases, err := memory.NewPhrases([]string{"Dry humour"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pages.ForgetApproved(phrases, pages.PreviewForget(phrases)); err != nil {
		t.Fatal(err)
	}
	if text := render(); strings.Contains(text, "Dry humour") {
		t.Fatal("the prompt kept what was forgotten")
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

// Kami does what takes a few calls and hands over what is long. The skills for Apps and
// plugins always have a CLI agent build.
func TestKamiChoosesBetweenDoingAndHandingOver(t *testing.T) {
	builder, err := appBuilderFiles.ReadFile("skills/app-builder/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{
		"chat": kamiPrompt, "preset": standardPresetDefinition().Persona.Suffix,
		"developer": string(kamiDeveloper), "builder": string(builder),
	} {
		if !strings.Contains(text, "subagent") || !strings.Contains(text, "CLI") {
			t.Errorf("%s does not say how work goes to CLI agents", name)
		}
	}
	for _, want := range []string{"**Do it yourself**", "**Hand it over**", "**Finish the thing itself.**", "**Keep this conversation light.**", "OpenCode", "agents_status"} {
		if !strings.Contains(kamiPrompt, want) {
			t.Errorf("missing routing instruction %q", want)
		}
	}
	for _, old := range []string{"You are the orchestrator", "even for small tasks", "Never take over execution yourself"} {
		if strings.Contains(kamiPrompt, old) {
			t.Errorf("the prompt still has every task handed over: %q", old)
		}
	}
}

func TestAppBuilderRefreshPreservesCustomInstructions(t *testing.T) {
	file := filepath.Join(t.TempDir(), "SKILL.md")
	old := "previous bundle"
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(old)))
	for _, text := range []string{old, "owner edits"} {
		if err := os.WriteFile(file, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
		if err := refreshAppBuilder(file, digest); err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(file)
		if err != nil || (text == old && !strings.Contains(string(got), "subagent")) || (text != old && string(got) != text) {
			t.Fatalf("refresh of %q: %s %v", text, got, err)
		}
	}
}
