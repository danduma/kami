package cliagents

import (
	"context"
	"errors"

	"kami/internal/cliagents/driver"
)

// ErrNoChatGPT means that no account of the owner's is signed in to ChatGPT.
var ErrNoChatGPT = errors.New("no Codex account is signed in to ChatGPT")

// ChatGPT returns the account whose ChatGPT login also serves speech: the first of the
// owner's Codex accounts that is signed in.
func (a *Accounts) ChatGPT() (Account, error) {
	all, err := a.Status()
	if err != nil {
		return Account{}, err
	}
	for _, status := range all {
		if account := status.Account; account.CLI == Codex && account.Enabled && status.SignedIn && !account.ForChannels {
			return account, nil
		}
	}
	return Account{}, ErrNoChatGPT
}

// WithChatGPT lends an environment for that account to work, which must end with its context.
func (a *Accounts) WithChatGPT(ctx context.Context, work func(context.Context, driver.Environment) error) error {
	account, err := a.ChatGPT()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(a.life, cancel)()
	done := make(chan error, 1)
	a.mu.Lock()
	begun := a.goLocked(func() {
		done <- borrow(a.Installs, a.Environments, account, "voice", func(env driver.Environment, _ *Use) error { return work(ctx, env) })
	})
	a.mu.Unlock()
	if !begun {
		return context.Canceled
	}
	return <-done
}
