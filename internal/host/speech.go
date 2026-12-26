package host

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"path/filepath"
	"time"

	sessionformat "kami/harness/session"
	"kami/internal/cliagents"
	"kami/internal/cliagents/driver"
	"kami/internal/speech"
	"kami/internal/speech/chatgpt"
	"kami/internal/speech/failure"
	"kami/internal/speech/live"
	"kami/internal/speech/local"
	"kami/internal/speech/models"
	"kami/internal/speech/outside"
)

// recogniser comes with the image; see build/speech.
const recogniser = "/usr/share/kami/speech/recognize.mjs"

const codexTime = 30 * time.Second // to start and give a token

// hostModel transcribes with a model on the Host.
type hostModel struct {
	engine *models.Engine
	id     string
}

func (m hostModel) Transcribe(ctx context.Context, a speech.Audio, emit func(speech.Update) error) error {
	text, err := m.engine.Transcribe(ctx, m.id, a.WAV)
	if err != nil {
		return err
	}
	return emit(speech.Update{Text: text, Final: true})
}

// chatGPTLogin lends Codex processes with the owner's ChatGPT login. Without agents on this
// Host, accounts is nil and nobody is signed in.
type chatGPTLogin struct{ accounts *cliagents.Accounts }

// name is empty while nobody is signed in.
func (l chatGPTLogin) name() string {
	if l.accounts == nil {
		return ""
	}
	account, err := l.accounts.ChatGPT()
	if err != nil {
		return ""
	}
	return account.ID + account.Login.At.String()
}

func (l chatGPTLogin) lend(ctx context.Context, notify func(string, json.RawMessage), work func(context.Context, *driver.CodexClient, string) error) error {
	if l.accounts == nil {
		return failure.New(failure.SignedOut, "this Host has no agents")
	}
	err := l.accounts.WithChatGPT(ctx, func(ctx context.Context, env driver.Environment) error {
		codex, err := driver.OpenCodexClient(ctx, env, notify)
		if err != nil {
			return err
		}
		return errors.Join(work(ctx, codex, env.Files), codex.Close())
	})
	if errors.Is(err, cliagents.ErrNoChatGPT) {
		return &failure.Error{Code: failure.SignedOut, Err: err}
	}
	return err
}

func (l chatGPTLogin) token(ctx context.Context, refresh bool) (token string, err error) {
	ctx, cancel := context.WithTimeout(ctx, codexTime)
	defer cancel()
	err = l.lend(ctx, nil, func(ctx context.Context, codex *driver.CodexClient, _ string) error {
		token, err = codex.ChatGPTToken(ctx, refresh)
		return err
	})
	return token, err
}

func openSpeech(root string, accounts *cliagents.Accounts) (*speech.Service, error) {
	login := chatGPTLogin{accounts}
	transcriber := &chatgpt.Transcriber{Token: login.token, Login: login.name}
	engine := models.Open(filepath.Join(root, ".dsh", "speech-models"), recogniser)
	s, err := speech.Open(filepath.Join(root, "speech.json"), func(c speech.Settings) speech.Provider {
		switch {
		case c.Source == speech.Outside:
			return outside.OpenAI{Key: c.APIKey}
		case c.Source == speech.Local:
			return local.Whisper{URL: c.LocalURL}
		case c.Source == speech.ChatGPT:
			return transcriber
		case engine.Known(c.Source):
			return hostModel{engine, c.Source}
		}
		return nil
	})
	if err != nil {
		engine.Close()
		return nil, err
	}
	s.SignedIn = func() bool { return login.name() != "" }
	s.Models = engine
	s.Prepare = func(source string) {
		ctx, cancel := context.WithTimeout(context.Background(), codexTime)
		defer cancel()
		if source == speech.ChatGPT {
			transcriber.Prepare(ctx)
		} else if engine.Known(source) {
			engine.Prepare(source)
		}
	}
	s.Calls = live.New(func(ctx context.Context, notify func(string, json.RawMessage), work func(context.Context, live.Codex, string) error) error {
		return login.lend(ctx, notify, func(ctx context.Context, codex *driver.CodexClient, folder string) error {
			return work(ctx, codex, folder)
		})
	})
	return s, nil
}

// speechHTTP serves the service, or says that its settings cannot be read, which must not
// keep the Host from starting.
func speechHTTP(s *speech.Service, err error) http.Handler {
	if err != nil {
		slog.Warn("speech settings unavailable", "error", err)
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, failure.Unavailable, http.StatusServiceUnavailable)
		})
	}
	return s.Handler()
}

// withSpeech keeps the Host awake during a call and while a model is downloaded.
func withSpeech(s *speech.Service, other func() (sessionformat.ActivitySnapshot, error)) func() (sessionformat.ActivitySnapshot, error) {
	return func() (sessionformat.ActivitySnapshot, error) {
		out, err := other()
		if s != nil && s.Busy() {
			out.Idle = false
		}
		return out, err
	}
}
