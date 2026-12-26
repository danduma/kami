package cliagents

import (
	"context"
	"errors"
	"testing"
	"time"

	"kami/internal/cliagents/driver"
)

func TestSpeechBorrowsTheFirstChatGPTLoginOfTheOwner(t *testing.T) {
	p := newPeople(t, slowly)
	token := func() (token string, err error) {
		err = p.accounts.WithChatGPT(t.Context(), func(ctx context.Context, env driver.Environment) error {
			codex, err := driver.OpenCodexClient(ctx, env, nil)
			if err != nil {
				return err
			}
			token, err = codex.ChatGPTToken(ctx, false)
			return errors.Join(err, codex.Close())
		})
		return token, err
	}
	if _, err := token(); !errors.Is(err, ErrNoChatGPT) {
		t.Fatalf("nobody is signed in: %v", err)
	}
	first := p.signedIn("", "a@example.com")
	p.signedIn("", "b@example.com")
	got, err := token()
	must(t, err)
	same(t, "token", got, "token of a@example.com")
	must(t, p.accounts.SignOut(t.Context(), first))
	got, err = token()
	must(t, err)
	same(t, "token after the sign-out", got, "token of b@example.com")
}

func TestABorrowedLoginEndsWithKami(t *testing.T) {
	p := newPeople(t, slowly)
	p.signedIn("", "a@example.com")
	begun, ended := make(chan struct{}), make(chan error, 1)
	go func() {
		ended <- p.accounts.WithChatGPT(context.Background(), func(ctx context.Context, env driver.Environment) error {
			codex, err := driver.OpenCodexClient(ctx, env, nil)
			if err != nil {
				return err
			}
			close(begun)
			<-ctx.Done()
			return codex.Close()
		})
	}()
	<-begun
	p.accounts.Close()
	select {
	case err := <-ended:
		must(t, err)
	case <-time.After(5 * time.Second):
		t.Fatal("the call goes on")
	}
}
