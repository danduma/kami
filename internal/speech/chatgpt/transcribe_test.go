package chatgpt

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"kami/internal/speech"
	"kami/internal/speech/failure"
)

func jwt(account string) string {
	return "e30." + base64.RawURLEncoding.EncodeToString([]byte(`{"https://api.openai.com/auth":{"chatgpt_account_id":"`+account+`"}}`)) + ".x"
}

func TestTokenIsRenewedOnceAndBelongsToTheLogin(t *testing.T) {
	asked, login, refused := []bool{}, "one", 1
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		file, _, err := r.FormFile("file")
		if err != nil {
			t.Error(err)
			return
		}
		sound, _ := io.ReadAll(file)
		if r.Header.Get("Authorization") != "Bearer "+jwt(login) || r.Header.Get("ChatGPT-Account-Id") != login || string(sound) != "sound" || r.FormValue("language") != "de" {
			t.Errorf("request: %v %q %v", r.Header, sound, r.Form)
		}
		if refused > 0 {
			refused--
			w.WriteHeader(401)
			return
		}
		_, _ = w.Write([]byte(`{"text":"hello","asset_pointer":"x"}`))
	}))
	defer server.Close()
	transcriber := &Transcriber{URL: server.URL, Login: func() string { return login },
		Token: func(_ context.Context, refresh bool) (string, error) {
			asked = append(asked, refresh)
			return jwt(login), nil
		}}
	hear := func() (text string, err error) {
		err = transcriber.Transcribe(t.Context(), speech.Audio{WAV: []byte("sound"), Language: "de-DE"}, func(u speech.Update) error { text = u.Text; return nil })
		return text, err
	}
	for range 2 {
		if text, err := hear(); err != nil || text != "hello" {
			t.Fatalf("%q %v", text, err)
		}
	}
	if len(asked) != 2 || asked[0] || !asked[1] {
		t.Errorf("tokens asked for: %v", asked)
	}
	login = "two"
	if _, err := hear(); err != nil || len(asked) != 3 {
		t.Errorf("after another sign-in: %v %v", asked, err)
	}
	refused = 2
	if _, err := hear(); failure.Code(err, "") != failure.SignedOut {
		t.Errorf("refused twice: %v", err)
	}
}

func TestFailuresAreNamedAndARecordingGetsASecondChance(t *testing.T) {
	answers := []int{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(answers[0])
		answers = answers[1:]
		_, _ = w.Write([]byte(`{"text":"kept"}`))
	}))
	defer server.Close()
	transcriber := &Transcriber{URL: server.URL, Login: func() string { return "one" }, Token: func(context.Context, bool) (string, error) { return "token", nil }}
	for _, c := range []struct {
		answers []int
		code    string
	}{{[]int{503, 200}, ""}, {[]int{503, 503}, failure.Unavailable}, {[]int{429}, failure.Limit}, {[]int{403}, failure.SignedOut}} {
		answers = c.answers
		err := transcriber.Transcribe(t.Context(), speech.Audio{}, func(speech.Update) error { return nil })
		if c.code == "" && err != nil || c.code != "" && failure.Code(err, failure.Unavailable) != c.code || len(answers) != 0 {
			t.Errorf("%v: %v", c, err)
		}
	}
	transcriber.Token = func(context.Context, bool) (string, error) { return "", nil }
	transcriber.token = ""
	if err := transcriber.Transcribe(t.Context(), speech.Audio{}, nil); failure.Code(err, "") != failure.SignedOut {
		t.Errorf("no ChatGPT login: %v", err)
	}
}

func TestALostAnswerIsAskedForAgain(t *testing.T) {
	var asked atomic.Int32
	lost := int32(1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		if asked.Add(1) <= lost {
			<-r.Context().Done()
			return
		}
		_, _ = w.Write([]byte(`{"text":"kept"}`))
	}))
	defer server.Close()
	transcriber := &Transcriber{URL: server.URL, Wait: 100 * time.Millisecond, Login: func() string { return "one" }, Token: func(context.Context, bool) (string, error) { return "token", nil }}
	text := ""
	emit := func(u speech.Update) error { text = u.Text; return nil }
	if err := transcriber.Transcribe(t.Context(), speech.Audio{}, emit); err != nil || text != "kept" || asked.Load() != 2 {
		t.Errorf("%q %v after %d tries", text, err, asked.Load())
	}
	asked.Store(0)
	lost = 9
	if err := transcriber.Transcribe(t.Context(), speech.Audio{}, emit); failure.Code(err, "") != failure.Network || asked.Load() != 2 {
		t.Errorf("never answered: %v after %d tries", err, asked.Load())
	}
}

func TestAConnectionIsTriedAgain(t *testing.T) {
	tries, lost := 0, 2
	connect := persistent(func(context.Context, string, string) (net.Conn, error) {
		if tries++; tries <= lost {
			return nil, errors.New("no answer")
		}
		return &net.TCPConn{}, nil
	})
	if connection, err := connect(t.Context(), "tcp", "x"); err != nil || connection == nil || tries != 3 {
		t.Errorf("%v after %d tries", err, tries)
	}
	tries, lost = 0, 99
	if _, err := connect(t.Context(), "tcp", "x"); err == nil || tries != 5 {
		t.Errorf("never connected: %v after %d tries", err, tries)
	}
}
