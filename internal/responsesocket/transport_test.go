package responsesocket

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// provider plays OpenAI: it keeps the last response of a socket and answers "answer N".
type provider struct {
	*httptest.Server
	mu       sync.Mutex
	sockets  int
	frames   []map[string]json.RawMessage
	plain    int
	refuse   int                                           // status of the handshake
	respond  func(c *websocket.Conn, n int) (handled bool) // instead of the usual answer
	accepted string
}

func start(t *testing.T) (*provider, *Transport) {
	p := &provider{}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !websocket.IsWebSocketUpgrade(r) {
			p.mu.Lock()
			p.plain++
			p.mu.Unlock()
			body, _ := io.ReadAll(r.Body)
			fmt.Fprintf(w, "data: over HTTP %s\n\n", body)
			return
		}
		if p.refuse != 0 {
			http.Error(w, `{"error":{"code":"no"}}`, p.refuse)
			return
		}
		c, err := (&websocket.Upgrader{EnableCompression: true}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		p.mu.Lock()
		p.sockets++
		p.accepted = r.Header.Get("Sec-WebSocket-Extensions")
		p.mu.Unlock()
		last := ""
		for {
			var frame map[string]json.RawMessage
			if c.ReadJSON(&frame) != nil {
				return
			}
			p.mu.Lock()
			p.frames = append(p.frames, frame)
			n := len(p.frames)
			respond := p.respond
			p.mu.Unlock()
			_ = c.WriteJSON(map[string]any{"type": "codex.response.metadata"})
			if respond != nil && respond(c, n) {
				continue
			}
			var previous string
			_ = json.Unmarshal(frame["previous_response_id"], &previous)
			if previous != "" && previous != last {
				_ = c.WriteJSON(map[string]any{"type": "error", "status": 400, "error": map[string]string{"code": "previous_response_not_found"}})
				continue
			}
			last = fmt.Sprint("resp_", n)
			_ = c.WriteJSON(map[string]any{"type": "response.created"})
			_ = c.WriteJSON(map[string]any{"type": "response.completed", "response": map[string]any{"id": last, "output": []any{
				map[string]any{"type": "reasoning", "id": "rs", "encrypted_content": "secret", "summary": []any{}},
				map[string]any{"type": "message", "id": "msg", "role": "assistant", "phase": "commentary", "content": []any{map[string]any{"type": "output_text", "text": "answer ", "annotations": []any{}}}},
				map[string]any{"type": "message", "id": "msg2", "role": "assistant", "content": []any{map[string]any{"type": "output_text", "text": fmt.Sprint(n)}}},
			}}})
		}
	}))
	transport := New(http.DefaultTransport)
	transport.endpoint = p.URL + "/v1/responses"
	t.Cleanup(func() { transport.CloseIdleConnections(); p.CloseClientConnections(); p.Close() })
	return p, transport
}

func post(ctx context.Context, transport *Transport, input ...string) (int, string, error) {
	body := `{"model":"m","stream":true,"tools":[1],"input":[` + strings.Join(input, ",") + `]}`
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, transport.endpoint, strings.NewReader(body))
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Authorization", "Bearer token")
	res, err := transport.RoundTrip(req)
	if err != nil {
		return 0, "", err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	return res.StatusCode, string(data), err
}

func user(text string) string {
	return `{"type":"message","role":"user","content":[{"type":"input_text","text":"` + text + `"}]}`
}

const (
	reasoning = `{"type":"reasoning","encrypted_content":"secret","summary":[]}`
	answer1   = `{"type":"message","role":"assistant","content":[{"type":"output_text","text":"answer 1"}]}`
)

func TestAConversationGoesOnWithOnlyWhatIsNew(t *testing.T) {
	p, transport := start(t)
	ctx := context.Background()
	status, body, err := post(ctx, transport, user("one"))
	if err != nil || status != 200 || !strings.HasSuffix(body, "\n\n") || strings.Count(body, "data: ") != 2 {
		t.Fatalf("status %d, %v:\n%s", status, err, body)
	}
	if _, _, err := post(ctx, transport, user("one"), reasoning, answer1, user("two")); err != nil {
		t.Fatal(err)
	}
	// The owner had something forgotten, so what the provider remembers no longer holds.
	if _, _, err := post(ctx, transport, user("ONE"), reasoning, answer1, user("two"), answer1, user("three")); err != nil {
		t.Fatal(err)
	}
	if p.sockets != 1 || len(p.frames) != 3 || !strings.Contains(p.accepted, "permessage-deflate") {
		t.Fatalf("%d sockets, %d requests, %q", p.sockets, len(p.frames), p.accepted)
	}
	if got := string(p.frames[1]["input"]); got != "["+user("two")+"]" || string(p.frames[1]["previous_response_id"]) != `"resp_1"` || string(p.frames[1]["tools"]) != "[1]" {
		t.Fatalf("the second request is %s", p.frames[1])
	}
	if p.frames[0]["stream"] != nil || string(p.frames[0]["type"]) != `"response.create"` || p.frames[2]["previous_response_id"] != nil || !strings.Contains(string(p.frames[2]["input"]), "ONE") {
		t.Fatalf("requests: %s", p.frames)
	}
}

func TestAnotherAnswerIsAnotherConversation(t *testing.T) {
	p, transport := start(t)
	for _, input := range [][]string{{user("one")}, {user("one"), reasoning, strings.Replace(answer1, "answer 1", "answer 2", 1), user("two")}} {
		if _, _, err := post(context.Background(), transport, input...); err != nil {
			t.Fatal(err)
		}
	}
	if p.frames[1]["previous_response_id"] != nil {
		t.Fatal("went on from an answer that the conversation does not have")
	}
}

func TestAForgottenResponseAndADeadSocketAreSentInFull(t *testing.T) {
	p, transport := start(t)
	ctx := context.Background()
	if _, _, err := post(ctx, transport, user("one")); err != nil {
		t.Fatal(err)
	}
	p.respond = func(c *websocket.Conn, n int) bool {
		if n == 2 {
			_ = c.WriteJSON(map[string]any{"type": "error", "status": 400, "error": map[string]string{"code": "previous_response_not_found"}})
		}
		if n == 4 {
			_ = c.Close()
		}
		return n == 2 || n == 4
	}
	for i := 0; i < 2; i++ {
		status, body, err := post(ctx, transport, user("one"), reasoning, answer1, user("two"))
		if err != nil || status != 200 || !strings.Contains(body, "response.completed") {
			t.Fatalf("status %d, %v: %s", status, err, body)
		}
	}
	if len(p.frames) != 5 || p.frames[2]["previous_response_id"] != nil || p.frames[4]["previous_response_id"] != nil {
		t.Fatalf("requests: %s", p.frames)
	}
}

func TestErrorsReadAsTheyDoOverHTTP(t *testing.T) {
	p, transport := start(t)
	p.respond = func(c *websocket.Conn, n int) bool {
		if n == 2 {
			_ = c.WriteJSON(map[string]any{"type": "response.created"})
		}
		_ = c.WriteJSON(map[string]any{"type": "error", "status": 429, "error": map[string]string{"code": "rate_limit_exceeded", "message": "slow down"}})
		return true
	}
	status, body, err := post(context.Background(), transport, user("one"))
	if err != nil || status != 429 || !strings.Contains(body, `"error":{"code":"rate_limit_exceeded"`) {
		t.Fatalf("status %d, %v: %s", status, err, body)
	}
	status, body, err = post(context.Background(), transport, user("one"))
	if err != nil || status != 200 || !strings.Contains(body, `{"code":"rate_limit_exceeded","message":"slow down","type":"error"}`) {
		t.Fatalf("status %d, %v: %s", status, err, body)
	}
	p.refuse = http.StatusUnauthorized
	if status, _, err = post(context.Background(), transport, user("one")); err != nil || status != 401 {
		t.Fatalf("status %d, %v", status, err)
	}
}

func TestWithoutSocketsRequestsGoOverHTTP(t *testing.T) {
	p, transport := start(t)
	p.refuse = http.StatusForbidden
	for i := 0; i < 2; i++ {
		if _, body, err := post(context.Background(), transport, user("one")); err != nil || !strings.Contains(body, `over HTTP {"model":"m"`) {
			t.Fatalf("%v: %s", err, body)
		}
	}
	p.refuse = 0
	if _, _, err := post(context.Background(), transport, user("one")); err != nil || p.plain != 3 || p.sockets != 0 {
		t.Fatalf("%v: %d over HTTP, %d sockets", err, p.plain, p.sockets)
	}
}

func TestStoppingAnAnswerStopsItAtTheProvider(t *testing.T) {
	p, transport := start(t)
	stopped := make(chan struct{})
	p.respond = func(c *websocket.Conn, n int) bool {
		if n > 1 {
			return false
		}
		_ = c.WriteJSON(map[string]any{"type": "response.created"})
		_, _, _ = c.ReadMessage()
		close(stopped)
		return true
	}
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(50*time.Millisecond, cancel)
	if _, _, err := post(ctx, transport, user("one")); err == nil {
		t.Fatal("a stopped answer ended well")
	}
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("the provider goes on")
	}
	if _, _, err := post(context.Background(), transport, user("one")); err != nil || p.sockets != 2 {
		t.Fatalf("%v, %d sockets", err, p.sockets)
	}
}

func TestSocketsAreReadyBeforeARequest(t *testing.T) {
	p, transport := start(t)
	ready := func() int {
		transport.mu.Lock()
		defer transport.mu.Unlock()
		return len(transport.idle)
	}
	req, _ := http.NewRequest(http.MethodHead, transport.endpoint, nil)
	req.Header.Set("Authorization", "Bearer token")
	for range 3 {
		if res, err := transport.RoundTrip(req); err != nil || res.StatusCode != 204 {
			t.Fatal(res, err)
		}
	}
	for deadline := time.Now().Add(5 * time.Second); ready() < spares; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("no socket is ready")
		}
	}
	if _, _, err := post(context.Background(), transport, user("one")); err != nil || p.sockets != spares {
		t.Fatalf("%v, %d sockets", err, p.sockets)
	}
	// Another sign-in must not use the sockets of the one before.
	if s, _ := transport.take("Bearer other", nil); s != nil {
		t.Fatal("took a socket of another sign-in")
	}
}
