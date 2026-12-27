package responsesocket

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	pingEvery = 25 * time.Second
	silence   = 70 * time.Second // Two lost pings and the connection counts as dead.
)

var errClosed = fmt.Errorf("the socket to the model provider closed: %w", io.ErrUnexpectedEOF)

// socket is one connection. It serves one request at a time.
type socket struct {
	conn     *websocket.Conn
	auth     string
	opened   time.Time
	messages chan []byte
	done     chan struct{}
	once     sync.Once

	// What the provider remembers. Only the holder of the socket uses these.
	response string
	input    []string // the items sent so far, each as compact JSON
	output   string   // what the model answered; see said
}

func newSocket(conn *websocket.Conn, auth string, ended func(*socket)) *socket {
	s := &socket{conn: conn, auth: auth, opened: time.Now(), messages: make(chan []byte, 256), done: make(chan struct{})}
	_ = conn.SetCompressionLevel(6)
	alive := func() { _ = conn.SetReadDeadline(time.Now().Add(silence)) }
	conn.SetPongHandler(func(string) error { alive(); return nil })
	go func() {
		defer ended(s)
		defer s.close()
		for {
			alive() // Here, because a slow reader can have held up the last message.
			_, message, err := conn.ReadMessage()
			if err != nil {
				return
			}
			select {
			case s.messages <- message:
			case <-s.done:
				return
			}
		}
	}()
	go func() {
		ping := time.NewTicker(pingEvery)
		defer ping.Stop()
		for {
			select {
			case <-s.done:
				return
			case <-ping.C:
				if s.dead() {
					ended(s)
				}
				if conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(pingEvery)) != nil {
					s.close()
				}
			}
		}
	}()
	return s
}

func (s *socket) close() {
	s.once.Do(func() {
		close(s.done)
		_ = s.conn.Close()
	})
}

func (s *socket) closed() bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

func (s *socket) dead() bool { return s.closed() || time.Since(s.opened) > maxAge }

// after returns what input adds to the conversation that the provider remembers, or nil if
// it is another conversation, or if anything of it has changed.
func (s *socket) after(input []json.RawMessage) []json.RawMessage {
	if s.response == "" || len(input) <= len(s.input) {
		return nil
	}
	for i, known := range s.input {
		if compact(input[i]) != known {
			return nil
		}
	}
	end := len(s.input)
	for end < len(input) && ofModel(input[end]) {
		end++
	}
	if end == len(input) || said(input[len(s.input):end]) != s.output {
		return nil
	}
	return input[end:]
}

func compact(raw json.RawMessage) string {
	var out bytes.Buffer
	if json.Compact(&out, raw) != nil {
		return string(raw)
	}
	return out.String()
}

type item struct {
	Type, Role, Name, Arguments string
	CallID                      string `json:"call_id"`
	Encrypted                   string `json:"encrypted_content"`
	Content                     json.RawMessage
}

func (i item) text() string {
	var text string
	if json.Unmarshal(i.Content, &text) == nil {
		return text
	}
	var parts []struct{ Text string }
	_ = json.Unmarshal(i.Content, &parts)
	for _, part := range parts {
		text += part.Text
	}
	return text
}

func ofModel(raw json.RawMessage) bool {
	var i item
	_ = json.Unmarshal(raw, &i)
	return i.Role == "assistant" || i.Type == "function_call" || i.Type == "reasoning"
}

// said reduces what a model answered to what counts, as a request repeats it without the
// IDs and can join the parts of a text.
func said(items []json.RawMessage) string {
	var out strings.Builder
	last := ""
	for _, raw := range items {
		var i item
		_ = json.Unmarshal(raw, &i)
		kind := i.Type
		if i.Role == "assistant" {
			kind = "message"
		}
		if kind != last || kind != "message" {
			out.WriteString("\x00" + kind + "\x00")
		}
		last = kind
		switch kind {
		case "message":
			out.WriteString(i.text())
		case "function_call":
			out.WriteString(i.CallID + "\x00" + i.Name + "\x00" + i.Arguments)
		default:
			out.WriteString(i.Encrypted)
		}
	}
	return out.String()
}

// request sends a request, or only rest of its input, and returns the answer in the form
// that the HTTP interface has. The socket goes to release when the answer is complete.
func (s *socket) request(req *http.Request, fields map[string]json.RawMessage, input, rest []json.RawMessage, release func(*socket)) (*http.Response, error) {
	frame := make(map[string]json.RawMessage, len(fields)+1)
	for name, value := range fields {
		frame[name] = value
	}
	if rest != nil {
		frame["input"], _ = json.Marshal(rest)
		frame["previous_response_id"], _ = json.Marshal(s.response)
	}
	s.response = "" // Until this one is complete.
	data, err := json.Marshal(frame)
	if err != nil {
		return nil, err
	}
	ctx := req.Context()
	// A stopped answer must also stop at the provider, and closing is the way.
	stop := context.AfterFunc(ctx, s.close)
	fail := func(err error) (*http.Response, error) {
		stop()
		s.close()
		return nil, err
	}
	_ = s.conn.SetWriteDeadline(time.Now().Add(time.Minute))
	if err := s.conn.WriteMessage(websocket.TextMessage, data); err != nil {
		return fail(err)
	}
	// Other events come first. An error before the response is an HTTP error.
	var first []byte
	for first == nil {
		message, err := s.next(ctx)
		if err != nil {
			return fail(err)
		}
		var event struct {
			Type   string
			Status int
			Error  json.RawMessage
		}
		_ = json.Unmarshal(message, &event)
		if event.Type == "error" {
			if event.Status < 400 {
				event.Status = http.StatusBadGateway
			}
			body, _ := json.Marshal(map[string]any{"error": event.Error})
			return fail(&refusal{event.Status, body})
		}
		if strings.HasPrefix(event.Type, "response.") {
			first = message
		}
	}
	reader, writer := io.Pipe()
	go func() {
		defer stop()
		known := make([]string, len(input))
		for i, item := range input {
			known[i] = compact(item)
		}
		for message := first; ; {
			var event struct {
				Type     string
				Error    struct{ Code, Message string }
				Response struct {
					ID     string
					Output []json.RawMessage
				}
			}
			_ = json.Unmarshal(message, &event)
			if event.Type == "error" { // In a stream, the HTTP interface has no object around it.
				message, _ = json.Marshal(map[string]string{"type": "error", "code": event.Error.Code, "message": event.Error.Message})
			}
			ended := false
			switch event.Type {
			case "response.completed":
				s.response, s.input, s.output = event.Response.ID, known, said(event.Response.Output)
				ended = true
			case "response.incomplete", "response.failed", "response.cancelled":
				ended = true
			}
			if ended {
				stop()     // The reader ends its context with the last event.
				release(s) // Before that event, because the next request can follow at once.
			}
			_, err := writer.Write(append(append([]byte("data: "), message...), "\n\n"...))
			if ended || event.Type == "error" {
				if !ended {
					s.close()
				}
				_ = writer.Close()
				return
			}
			if err == nil {
				message, err = s.next(ctx)
			}
			if err != nil {
				s.close()
				_ = writer.CloseWithError(err)
				return
			}
		}
	}()
	res := answer(req, http.StatusOK, nil)
	res.Header.Set("Content-Type", "text/event-stream")
	res.Body, res.ContentLength = reader, -1
	return res, nil
}

func (s *socket) next(ctx context.Context) ([]byte, error) {
	select {
	case message := <-s.messages:
		return message, nil
	default:
	}
	select {
	case message := <-s.messages:
		return message, nil
	case <-s.done:
		if ctx.Err() != nil {
			return nil, context.Cause(ctx)
		}
		return nil, errClosed
	case <-ctx.Done():
		return nil, context.Cause(ctx)
	}
}
