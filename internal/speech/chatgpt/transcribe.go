// Package chatgpt transcribes with the owner's ChatGPT plan.
package chatgpt

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"kami/internal/speech"
	"kami/internal/speech/failure"
)

// The service behind the microphone button of the Codex app. It is not a documented API, so
// any answer that is not a transcript is reported as a failure.
const address = "https://chatgpt.com/backend-api/transcribe"

const (
	keep    = 5 * time.Minute // for which a token is used again; starting Codex takes a second
	timeout = 2 * time.Minute
)

// Transcriber gets its token from Token, which can ask for a new one. Login names the login
// that is there now, so that the token of another one is not used again.
type Transcriber struct {
	Token func(ctx context.Context, refresh bool) (string, error)
	Login func() string

	URL string // for tests

	mu    sync.Mutex
	token string
	login string
	at    time.Time
}

func (t *Transcriber) current(ctx context.Context, refresh bool) (string, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	login := t.Login()
	if !refresh && t.token != "" && t.login == login && time.Since(t.at) < keep {
		return t.token, nil
	}
	token, err := t.Token(ctx, refresh)
	if err != nil {
		return "", err
	}
	if token == "" {
		return "", failure.New(failure.SignedOut, "Codex is not signed in to ChatGPT")
	}
	t.token, t.login, t.at = token, login, time.Now()
	return token, nil
}

// Prepare gets the token while the person is still speaking.
func (t *Transcriber) Prepare(ctx context.Context) { _, _ = t.current(ctx, false) }

func accountOf(token string) string {
	parts := strings.Split(token, ".")
	if len(parts) < 2 {
		return ""
	}
	data, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var claims struct {
		Auth struct {
			Account string `json:"chatgpt_account_id"`
		} `json:"https://api.openai.com/auth"`
	}
	_ = json.Unmarshal(data, &claims)
	return claims.Auth.Account
}

func (t *Transcriber) send(ctx context.Context, a speech.Audio, refresh bool) (*http.Response, error) {
	token, err := t.current(ctx, refresh)
	if err != nil {
		return nil, err
	}
	url := t.URL
	if url == "" {
		url = address
	}
	request, err := speech.MultipartRequest(ctx, url, a, map[string]string{})
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	if account := accountOf(token); account != "" {
		request.Header.Set("ChatGPT-Account-Id", account)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return nil, &failure.Error{Code: failure.Network, Err: err}
	}
	return response, nil
}

func (t *Transcriber) Transcribe(ctx context.Context, a speech.Audio, emit func(speech.Update) error) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	response, err := t.send(ctx, a, false)
	switch {
	case err == nil && response.StatusCode == http.StatusUnauthorized:
		response.Body.Close()
		response, err = t.send(ctx, a, true)
	case failure.Code(err, "") == failure.Network && ctx.Err() == nil, err == nil && response.StatusCode >= 500:
		// The words are gone if this fails, so it gets a second chance.
		if err == nil {
			response.Body.Close()
		}
		response, err = t.send(ctx, a, false)
	}
	if err != nil {
		return err
	}
	switch response.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		response.Body.Close()
		return failure.New(failure.SignedOut, fmt.Sprintf("ChatGPT answered %d", response.StatusCode))
	case http.StatusTooManyRequests:
		response.Body.Close()
		return failure.New(failure.Limit, "ChatGPT's limit for transcription was reached")
	}
	return speech.ReadJSON(response, emit)
}
