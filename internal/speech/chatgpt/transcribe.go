// Package chatgpt transcribes with the owner's ChatGPT plan.
package chatgpt

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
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

const keep = 5 * time.Minute // for which a token is used again; starting Codex takes a second

// patience is how long one try may take. An answer usually comes in two seconds, so one that
// takes much longer is lost, and asking again is faster than waiting.
func patience(wav []byte) time.Duration {
	const second = 32000 // bytes of 16 kHz 16-bit sound
	return 15*time.Second + time.Duration(len(wav))*time.Second/second/10
}

type dial = func(ctx context.Context, network, address string) (net.Conn, error)

// persistent opens a connection in several short tries. On some networks a part of the tries is
// never answered, while the next one takes milliseconds; the usual dialer waits 15 seconds.
func persistent(once dial) dial {
	return func(ctx context.Context, network, address string) (connection net.Conn, err error) {
		for range 5 {
			if connection, err = once(ctx, network, address); err == nil || ctx.Err() != nil {
				return connection, err
			}
		}
		return nil, err
	}
}

var transport = func() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	// The time covers the handshake too, which can also be left without an answer.
	t.DialTLSContext = persistent((&tls.Dialer{NetDialer: &net.Dialer{Timeout: 3 * time.Second},
		Config: &tls.Config{NextProtos: []string{"h2", "http/1.1"}}}).DialContext)
	return t
}()

// Transcriber gets its token from Token, which can ask for a new one. Login names the login
// that is there now, so that the token of another one is not used again.
type Transcriber struct {
	Token func(ctx context.Context, refresh bool) (string, error)
	Login func() string

	URL  string        // for tests
	Wait time.Duration // for tests, instead of patience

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

// try sends the recording once and reads the whole answer.
func (t *Transcriber) try(ctx context.Context, a speech.Audio, refresh bool) (status int, update speech.Update, err error) {
	token, err := t.current(ctx, refresh)
	if err != nil {
		return 0, update, err
	}
	wait := t.Wait
	if wait == 0 {
		wait = patience(a.WAV)
	}
	ctx, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	url := t.URL
	if url == "" {
		url = address
	}
	request, err := speech.MultipartRequest(ctx, url, a, map[string]string{})
	if err != nil {
		return 0, update, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	if account := accountOf(token); account != "" {
		request.Header.Set("ChatGPT-Account-Id", account)
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return 0, update, &failure.Error{Code: failure.Network, Err: err}
	}
	err = speech.ReadJSON(response, func(u speech.Update) error { update = u; return nil })
	if err != nil && ctx.Err() != nil {
		err = &failure.Error{Code: failure.Network, Err: err}
	}
	return response.StatusCode, update, err
}

func (t *Transcriber) Transcribe(ctx context.Context, a speech.Audio, emit func(speech.Update) error) error {
	status, update, err := t.try(ctx, a, false)
	// The words are gone if this fails, so it gets a second chance.
	if again := status == http.StatusUnauthorized; again || failure.Code(err, "") == failure.Network && ctx.Err() == nil || status >= 500 {
		status, update, err = t.try(ctx, a, again)
	}
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return failure.New(failure.SignedOut, fmt.Sprintf("ChatGPT answered %d", status))
	case http.StatusTooManyRequests:
		return failure.New(failure.Limit, "ChatGPT's limit for transcription was reached")
	}
	if err != nil {
		return err
	}
	return emit(update)
}
