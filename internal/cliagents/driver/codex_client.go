package driver

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
)

// CodexClient talks to a codex app-server of its own, for what is not a task: the login's
// token and voice calls.
type CodexClient struct {
	p      *Process
	notify func(method string, params json.RawMessage)
	ended  chan struct{}

	mu      sync.Mutex
	last    int
	waiting map[int]chan codexReply
}

type codexReply struct {
	Result json.RawMessage
	Error  *rpcError
}

// OpenCodexClient gives notify each notification in order. It must not wait for a Call.
func OpenCodexClient(ctx context.Context, env Environment, notify func(string, json.RawMessage)) (*CodexClient, error) {
	p, err := Start(env, env.Files, "app-server", "-c", "features.apps=false")
	if err != nil {
		return nil, err
	}
	c := &CodexClient{p: p, notify: notify, ended: make(chan struct{}), waiting: map[int]chan codexReply{}}
	go c.read()
	if err := c.Call(ctx, "initialize", codexHello, nil); err != nil {
		return nil, errors.Join(err, c.Close())
	}
	if err := c.send(ctx, object{"jsonrpc": "2.0", "method": "initialized"}); err != nil {
		return nil, errors.Join(err, c.Close())
	}
	return c, nil
}

func (c *CodexClient) read() {
	defer close(c.ended)
	for {
		line, err := c.p.ReadLine()
		if err != nil {
			return
		}
		var message struct {
			ID     *int
			Method string
			Params json.RawMessage
			codexReply
		}
		if json.Unmarshal(line, &message) != nil {
			continue
		}
		switch {
		case message.Method != "" && message.ID != nil:
			// Nothing here can approve anything for the person.
			go func() {
				_ = c.send(context.Background(), object{"jsonrpc": "2.0", "id": *message.ID, "error": object{"code": -32601, "message": "not supported"}})
			}()
		case message.Method != "":
			if c.notify != nil {
				c.notify(message.Method, message.Params)
			}
		case message.ID != nil:
			c.mu.Lock()
			reply := c.waiting[*message.ID]
			delete(c.waiting, *message.ID)
			c.mu.Unlock()
			if reply != nil {
				reply <- message.codexReply
			}
		}
	}
}

func (c *CodexClient) send(ctx context.Context, message object) error {
	line, err := json.Marshal(message)
	if err != nil {
		return err
	}
	return c.p.WriteLine(ctx, line)
}

// Call waits for the answer, which goes to result if that is not nil.
func (c *CodexClient) Call(ctx context.Context, method string, params, result any) error {
	reply := make(chan codexReply, 1)
	c.mu.Lock()
	c.last++
	id := c.last
	c.waiting[id] = reply
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.waiting, id)
		c.mu.Unlock()
	}()
	if err := c.send(ctx, object{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
		return err
	}
	select {
	case answer := <-reply:
		if answer.Error != nil {
			return answer.Error
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(answer.Result, result)
	case <-c.ended:
		return errors.New("Codex stopped")
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Ended is closed when Codex has gone.
func (c *CodexClient) Ended() <-chan struct{} { return c.ended }

func (c *CodexClient) Close() error { return c.p.Stop(nil) }

// ChatGPTToken returns the token of the login, which Codex keeps fresh. It is empty if the
// login is not one of ChatGPT.
func (c *CodexClient) ChatGPTToken(ctx context.Context, refresh bool) (string, error) {
	var status struct{ AuthMethod, AuthToken string }
	if err := c.Call(ctx, "getAuthStatus", object{"includeToken": true, "refreshToken": refresh}, &status); err != nil || status.AuthMethod != "chatgpt" {
		return "", err
	}
	return status.AuthToken, nil
}
