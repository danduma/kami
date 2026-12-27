// Package responsesocket sends model requests to OpenAI over WebSockets that stay open.
//
// Every Responses request holds the whole conversation and all tool definitions, and the
// provider sends the definitions back three times. Over a slow line that takes seconds
// before the first word. A socket needs no new handshake, compresses both directions, and
// remembers the last response: a request that goes on from it sends only what is new.
package responsesocket

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Endpoint is the only address whose requests take a socket.
const Endpoint = "https://api.openai.com/v1/responses"

const (
	connectTime = 10 * time.Second
	maxAge      = 55 * time.Minute // The provider closes a socket after 60 minutes.
	keepWarm    = 2 * time.Hour    // How long after the last request sockets are kept open.
	spares      = 2                // One for the chat, and one for what is asked beside it.
	maxIdle     = 4
	maxBody     = 4 << 20 // Images above this take the ordinary way.
	pauseAfter  = 10 * time.Minute
)

// Transport is a http.RoundTripper. Requests that no socket can take go to Base.
type Transport struct {
	Base     http.RoundTripper
	endpoint string // tests have their own

	mu       sync.Mutex
	idle     []*socket // the most recently used last
	auth     string    // of the last request; only its sockets are taken
	lastUse  time.Time
	opening  int
	pausedTo time.Time // Sockets do not get through, so Base has everything.
	closed   bool
}

func New(base http.RoundTripper) *Transport { return &Transport{Base: base, endpoint: Endpoint} }

// Warm has sockets ready before there is a request. Send it through the same transports as
// the requests, because one of them can add the credentials. Otherwise key is the API key.
func Warm(ctx context.Context, through http.RoundTripper, key string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, Endpoint, nil)
	if err != nil {
		return err
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res, err := through.RoundTrip(req)
	if err != nil {
		return err
	}
	return res.Body.Close()
}

func (t *Transport) CloseIdleConnections() {
	t.mu.Lock()
	idle := t.idle
	t.idle, t.closed = nil, true
	t.mu.Unlock()
	for _, s := range idle {
		s.close()
	}
	if base, ok := t.Base.(interface{ CloseIdleConnections() }); ok {
		base.CloseIdleConnections()
	}
}

func (t *Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.String() != t.endpoint {
		return t.Base.RoundTrip(req)
	}
	auth := req.Header.Get("Authorization")
	if req.Method == http.MethodHead {
		t.use(auth)
		t.openSpares()
		return answer(req, http.StatusNoContent, nil), nil
	}
	if req.Method != http.MethodPost || req.Header.Get("Accept") != "text/event-stream" || req.Body == nil || req.ContentLength > maxBody {
		return t.Base.RoundTrip(req)
	}
	body, err := io.ReadAll(req.Body)
	_ = req.Body.Close()
	if err != nil {
		return nil, err
	}
	overHTTP := func() (*http.Response, error) {
		again := req.Clone(req.Context())
		again.Body = io.NopCloser(bytes.NewReader(body))
		return t.Base.RoundTrip(again)
	}
	var fields map[string]json.RawMessage
	var input []json.RawMessage
	if json.Unmarshal(body, &fields) != nil || json.Unmarshal(fields["input"], &input) != nil || t.paused() {
		return overHTTP()
	}
	delete(fields, "stream")
	fields["type"] = json.RawMessage(`"response.create"`)

	t.use(auth)
	s, rest := t.take(auth, input)
	for {
		used := s != nil // It can have died without a sign.
		if s == nil {
			if s, err = t.open(req.Context(), auth); err != nil {
				var refused *refusal
				switch {
				case req.Context().Err() != nil:
					return nil, context.Cause(req.Context())
				case errors.As(err, &refused) && refused.status != http.StatusForbidden && refused.status != http.StatusNotFound && refused.status != http.StatusUpgradeRequired:
					return answer(req, refused.status, refused.body), nil
				}
				slog.Info("no socket to the model provider; using HTTP", "error", err)
				t.pause()
				return overHTTP()
			}
		}
		res, err := s.request(req, fields, input, rest, t.release)
		var failed *refusal
		switch {
		case err == nil:
			return res, nil
		case req.Context().Err() != nil:
			return nil, context.Cause(req.Context())
		case errors.As(err, &failed) && (rest != nil || used && bytes.Contains(failed.body, []byte("websocket_connection_limit_reached"))):
			// It no longer has the response before, or is too old.
		case errors.As(err, &failed):
			return answer(req, failed.status, failed.body), nil
		case !used:
			return nil, err
		}
		s, rest = nil, nil
	}
}

func (t *Transport) use(auth string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.auth, t.lastUse = auth, time.Now()
}

func (t *Transport) paused() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.closed || time.Now().Before(t.pausedTo)
}

func (t *Transport) pause() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.pausedTo = time.Now().Add(pauseAfter)
}

// take prefers the socket that remembers the conversation, and says what is new for it.
// Without such a one it takes the socket that waited longest, as the others remember
// conversations that are more likely to go on.
func (t *Transport) take(auth string, input []json.RawMessage) (*socket, []json.RawMessage) {
	t.mu.Lock()
	defer t.mu.Unlock()
	pick, rest := -1, []json.RawMessage(nil)
	for i, s := range t.idle {
		if s.auth != auth || s.dead() {
			continue
		}
		if more := s.after(input); more != nil {
			pick, rest = i, more
		} else if pick < 0 {
			pick = i
		}
	}
	if pick < 0 {
		return nil, nil
	}
	s := t.idle[pick]
	t.idle = append(t.idle[:pick:pick], t.idle[pick+1:]...)
	return s, rest
}

func (t *Transport) release(s *socket) {
	t.mu.Lock()
	keep := !t.closed && !s.dead()
	var extra *socket
	if keep {
		t.idle = append(t.idle, s)
		if len(t.idle) > maxIdle {
			extra, t.idle = t.idle[0], t.idle[1:]
		}
	}
	t.mu.Unlock()
	if !keep {
		s.close()
	}
	if extra != nil {
		extra.close()
	}
}

// ended removes a socket that closed or grew old while nobody used it.
func (t *Transport) ended(s *socket) {
	t.mu.Lock()
	idle := false
	for i, other := range t.idle {
		if other == s {
			t.idle, idle = append(t.idle[:i:i], t.idle[i+1:]...), true
			break
		}
	}
	if !idle && !s.closed() {
		t.mu.Unlock()
		return // It is in use, and release closes it.
	}
	again := idle && s.auth == t.auth && time.Since(t.lastUse) < keepWarm
	t.mu.Unlock()
	s.close()
	if again {
		t.openSpares()
	}
}

// openSpares has sockets ready, so that the next request need not wait for one.
func (t *Transport) openSpares() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed || time.Now().Before(t.pausedTo) {
		return
	}
	auth, ready := t.auth, t.opening
	for _, s := range t.idle {
		if s.auth == auth {
			ready++
		}
	}
	for ; ready < spares; ready++ {
		t.opening++
		go func() {
			s, err := t.open(context.Background(), auth)
			t.mu.Lock()
			t.opening--
			t.mu.Unlock()
			if err != nil {
				slog.Debug("open a socket to the model provider", "error", err)
				return
			}
			t.release(s)
		}()
	}
}

func (t *Transport) open(ctx context.Context, auth string) (*socket, error) {
	ctx, cancel := context.WithTimeout(ctx, connectTime)
	defer cancel()
	dialer := websocket.Dialer{Proxy: http.ProxyFromEnvironment, HandshakeTimeout: connectTime, EnableCompression: true}
	conn, res, err := dialer.DialContext(ctx, "ws"+strings.TrimPrefix(t.endpoint, "http"), http.Header{"Authorization": {auth}})
	if err != nil {
		if res != nil {
			body, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
			_ = res.Body.Close()
			return nil, &refusal{res.StatusCode, body}
		}
		return nil, err
	}
	return newSocket(conn, auth, t.ended), nil
}

// refusal is an answer of the provider that is not a response of the model.
type refusal struct {
	status int
	body   []byte
}

func (r *refusal) Error() string { return "the model provider answered " + http.StatusText(r.status) }

func answer(req *http.Request, status int, body []byte) *http.Response {
	return &http.Response{Status: http.StatusText(status), StatusCode: status, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1,
		Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(bytes.NewReader(body)), ContentLength: int64(len(body)), Request: req}
}
