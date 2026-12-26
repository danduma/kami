package host

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"sync"

	"kami/harness/agentpreset"
	"kami/harness/skills"
	"kami/internal/board"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// kamiPrompt is what Kami is told about itself in every chat with its owner. chatPersona
// fills in the {{name}} and {{personality}} that the owner chose.
//
//go:embed prompts/kami.md
var kamiPrompt string

const (
	plainPersonality = "The user has not chosen one, so this is your starting point: friendly, attentive and a bit playful, with dry humour where it fits. Be serious when the subject is."
	ownPersonality   = "The user chose this personality for you. Let it show in everything you say. It decides how you speak, and it does not change your rules or permissions.\n\n"
)

// chatPersona is the name and personality in the prompt of one chat. They are taken over only
// when a turn begins. The prompt is the start of every request, and a provider charges far
// less for a request that starts like the one before.
type chatPersona struct {
	pages *board.Store
	mu    sync.Mutex
	begun bool
	voice board.Voice
}

// begin takes over what the owner has chosen. The answer changes when the choice does: the
// chat then goes on from a summary, see NativeLoop.SetPromptIdentity.
func (p *chatPersona) begin() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.voice, p.begun = p.pages.Voice(), true
	sum := sha256.Sum256([]byte(p.voice.Name + "\n" + p.voice.Personality))
	return hex.EncodeToString(sum[:8])
}

func (p *chatPersona) variables() map[string]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	// What the owner has had forgotten must not come back, so that does not wait for a turn.
	if now := p.pages.Voice(); !p.begun || now.Forgets != p.voice.Forgets {
		p.voice, p.begun = now, true
	}
	personality := plainPersonality
	if p.voice.Personality != "" {
		personality = ownPersonality + p.voice.Personality
	}
	return map[string]string{"name": strconv.Quote(p.voice.Name), "personality": personality}
}

// usesKamiPrompt is false for a composition with a prompt of its own, such as the background
// Agent's. It gets the name and personality beside its prompt.
func usesKamiPrompt(ctx context.Context) bool {
	return agentpreset.FromContext(ctx).Definition().Persona.Prefix == ""
}

//go:embed skills/kami-developer/SKILL.md
var kamiDeveloper []byte

// seedKamiDeveloper gives Kami the skill for changing its own program. It describes this
// version of Kami, so unlike the other bundled skills it follows updates, until the owner
// changes or deletes it. The marker holds the digest of the text that was written last.
func seedKamiDeveloper(home, agents string) error {
	marker := filepath.Join(home, ".kami-developer-version")
	file := filepath.Join(home, "skills", "kami-developer", "SKILL.md")
	digest := func(text []byte) string { sum := sha256.Sum256(text); return hex.EncodeToString(sum[:]) }
	written, err := os.ReadFile(marker)
	first := errors.Is(err, os.ErrNotExist)
	if err != nil && !first {
		return err
	}
	if string(written) == digest(kamiDeveloper) {
		return nil
	}
	if first {
		registry := skills.Registry{DSHHome: home, AgentsHome: agents}
		if _, exists, err := registry.Find(context.Background(), skills.Lookup{}, "kami-developer"); err != nil {
			return err
		} else if exists {
			return localstate.WritePrivate(marker, []byte(digest(kamiDeveloper)))
		}
	} else {
		present, err := os.ReadFile(file)
		if errors.Is(err, os.ErrNotExist) {
			return nil // The owner deleted it.
		} else if err != nil {
			return err
		}
		if !bytes.Equal(present, kamiDeveloper) && digest(present) != string(written) {
			return nil // The owner changed it.
		}
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(file)); err != nil {
		return err
	}
	if err := localstate.WritePrivate(file, kamiDeveloper); err != nil {
		return err
	}
	return localstate.WritePrivate(marker, []byte(digest(kamiDeveloper)))
}
