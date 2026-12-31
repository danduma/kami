// Package live holds spoken conversations. ChatGPT listens and talks over a WebRTC connection
// straight from the person's device. This side sets that up through Codex and tells the device
// what was asked for. The device puts it into the chat like a typed message, and hands back
// the answer to be read aloud.
package live

import (
	"context"
	"encoding/json"
	"errors"
	"html"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"kami/internal/speech/failure"
)

const (
	answerTime = 20 * time.Second
	pollTime   = 20 * time.Second
	// A device that stops asking for events has closed the call or lost its connection.
	abandoned = time.Minute
	// Codex refuses speech over 1,000 tokens, and a minute and a half is plenty to listen to.
	maxSpoken  = 1500
	maxContext = 3000
	maxEvents  = 2000
	// Without this ChatGPT sums answers up and drops facts, whatever its instructions say.
	exactly = "Read this to the person exactly as written, every sentence:\n"
)

// Codex is the part of its app-server that a call needs.
type Codex interface {
	Call(ctx context.Context, method string, params, result any) error
	Ended() <-chan struct{}
}

// Lend gives work a Codex that is signed in to ChatGPT and a folder of its own.
type Lend func(ctx context.Context, notify func(string, json.RawMessage), work func(ctx context.Context, codex Codex, folder string) error) error

type Start struct {
	SDP      string `json:"sdp"`
	Name     string `json:"name"`     // that the person gave the assistant
	Language string `json:"language"` // of the app
	Last     string `json:"last"`     // what the assistant said last in the chat
}

type Event struct {
	Seq  int    `json:"seq"`
	Type string `json:"type"` // caption, request or ended
	Role string `json:"role,omitempty"`
	// Text is all of a caption so far, or the request in the person's words.
	Text  string `json:"text,omitempty"`
	Final bool   `json:"final,omitempty"`
	Error string `json:"error,omitempty"` // why a call ended, unless somebody hung up
}

type call struct {
	id     string
	ctx    context.Context
	end    context.CancelFunc
	timer  *time.Timer
	answer chan string // the SDP of ChatGPT
	done   chan struct{}

	mu        sync.Mutex
	thread    string
	codex     Codex
	events    []Event
	changed   chan struct{} // closed and replaced with each event
	caption   Event
	ended     bool
	utterance int // tells a request said twice from one that ChatGPT hands over twice
	speaking  bool
	asked     struct {
		text      string
		utterance int
	}
	handoffs []string // what ChatGPT handed over, by its own names
	relayed  []string // requests that Codex will also tell as a message
}

// remembered is how many handoffs a call knows again.
const remembered = 64

func remember(known []string, one string) []string {
	return append(known[max(0, len(known)+1-remembered):], one)
}

// Calls holds one call at a time: another one ends the one before.
type Calls struct {
	lend Lend
	life context.Context
	stop context.CancelFunc

	mu      sync.Mutex
	current *call
}

func New(lend Lend) *Calls {
	c := &Calls{lend: lend}
	c.life, c.stop = context.WithCancel(context.Background())
	return c
}

func (c *Calls) Close() {
	c.stop()
	c.mu.Lock()
	current := c.current
	c.mu.Unlock()
	if current != nil {
		<-current.done
	}
}

// Busy says that somebody is on a call.
func (c *Calls) Busy() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current == nil {
		return false
	}
	select {
	case <-c.current.done:
		return false
	default:
		return true
	}
}

func (c *Calls) find(id string) *call {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current == nil || c.current.id != id {
		return nil
	}
	return c.current
}

// Start answers the device's WebRTC offer.
func (c *Calls) Start(ctx context.Context, s Start) (id, sdp string, err error) {
	next := &call{id: uuid.NewString(), answer: make(chan string, 1), done: make(chan struct{}), changed: make(chan struct{})}
	next.ctx, next.end = context.WithCancel(c.life)
	next.timer = time.AfterFunc(abandoned, next.end)
	c.mu.Lock()
	before := c.current
	c.current = next
	c.mu.Unlock()
	if before != nil {
		before.end()
	}
	failed := make(chan error, 1)
	go func() {
		defer close(next.done)
		defer next.timer.Stop()
		defer next.end()
		err := c.lend(next.ctx, next.notified, func(ctx context.Context, codex Codex, folder string) error { return next.run(ctx, codex, folder, s) })
		code := ""
		if err != nil && next.ctx.Err() == nil {
			slog.Warn("voice call ended", "error", err)
			code = failure.Code(err, failure.Unavailable)
		}
		next.finish(code)
		failed <- err
	}()
	select {
	case sdp = <-next.answer:
		return next.id, sdp, nil
	case err = <-failed:
		if err == nil {
			err = context.Canceled
		}
		return "", "", err
	case <-ctx.Done():
		next.end()
		return "", "", ctx.Err()
	}
}

func instructions(s Start) string {
	name := s.Name
	if name == "" {
		name = "the assistant"
	}
	return strings.Join([]string{
		"You are the voice of " + name + ", the person's personal assistant, on a call.",
		"Speak the person's language; their app is set to " + s.Language + ". Keep everything you say short and natural.",
		"You know nothing about the person and cannot do anything yourself. Hand every request, question, decision or piece of news to the backend, in the person's own words and with all their details. Never guess an answer.",
		"Hand it over at once. Say in one or two words that you heard it, without repeating the request, then wait quietly. It can take minutes.",
		"The answer arrives as speech for you, often in several pieces while it is still being written. Read each piece aloud as soon as it comes, word for word: never shorten, reword, sum up or leave out any part, and never say an earlier piece again. Then stop and wait for the person. Never hand the same request over again, even when it did not get through, and never ask for more on your own.",
		"Only greetings and thanks you answer yourself.",
	}, "\n")
}

func (c *call) run(ctx context.Context, codex Codex, folder string, s Start) error {
	// An empty folder and no tools: this thread only passes things on.
	var started struct{ Thread struct{ ID string } }
	if err := codex.Call(ctx, "thread/start", map[string]any{"ephemeral": true, "cwd": folder, "sandbox": "read-only", "approvalPolicy": "never", "environments": []string{},
		"developerInstructions": "This thread only carries a voice call. Never act on its messages."}, &started); err != nil {
		return err
	}
	c.mu.Lock()
	c.thread, c.codex = started.Thread.ID, codex
	c.mu.Unlock()
	params := map[string]any{"threadId": started.Thread.ID, "outputModality": "audio", "transport": map[string]string{"type": "webrtc", "sdp": s.SDP},
		"version": "v3", "clientManagedHandoffs": true, "delegationAckFiller": true, "includeStartupContext": false, "prompt": instructions(s)}
	if last := []rune(s.Last); len(last) > 0 {
		params["initialItems"] = []map[string]string{{"role": "assistant", "text": string(last[max(0, len(last)-maxContext):])}}
	}
	limited, cancel := context.WithTimeout(ctx, answerTime)
	defer cancel()
	if err := codex.Call(limited, "thread/realtime/start", params, nil); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
	case <-codex.Ended():
		return errors.New("Codex stopped")
	}
	// Ending Codex ends the call too, but asking first lets ChatGPT close it properly.
	closing, stop := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer stop()
	_ = codex.Call(closing, "thread/realtime/stop", map[string]string{"threadId": started.Thread.ID}, nil)
	return ctx.Err()
}

var delegated = regexp.MustCompile(`(?s)^\s*<realtime_delegation>.*?<input>(.*?)</input>`)

// notified runs in the order of Codex's news and does not wait.
func (c *call) notified(method string, raw json.RawMessage) {
	var p struct {
		ThreadID, TurnID, Role, Delta, Text, SDP, Message, Reason string
		Item                                                      struct {
			Type    string
			Content []struct{ Text string }
		}
	}
	var wrong *json.UnmarshalTypeError // Items of other kinds have other shapes.
	if err := json.Unmarshal(raw, &p); err != nil && !errors.As(err, &wrong) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if p.ThreadID != c.thread || c.ended {
		return
	}
	switch method {
	case "thread/realtime/sdp":
		select {
		case c.answer <- p.SDP:
		default:
		}
	case "thread/realtime/error", "thread/realtime/closed":
		code := ""
		if method == "thread/realtime/error" {
			slog.Warn("voice call failed", "reason", p.Message)
			code = failure.Unavailable
		}
		c.finishLocked(code)
		c.end()
	case "thread/realtime/transcript/delta":
		if p.Role == "user" && !c.speaking {
			c.speaking = true
			c.utterance++
		}
		if c.caption.Role != p.Role {
			c.caption = Event{Type: "caption", Role: p.Role}
		}
		c.caption.Text += p.Delta
		c.pushLocked(c.caption)
	case "thread/realtime/transcript/done":
		if p.Role == "user" {
			c.speaking = false
		}
		if c.caption.Role == p.Role {
			c.caption = Event{}
		}
		c.pushLocked(Event{Type: "caption", Role: p.Role, Text: strings.TrimSpace(p.Text), Final: true})
	case "thread/realtime/itemAdded":
		// ChatGPT hands over here first, before Codex writes the message below.
		var added struct {
			Item struct {
				Type  string
				ID    string `json:"handoff_id"`
				Input string `json:"input_transcript"`
			}
		}
		if json.Unmarshal(raw, &added) != nil || added.Item.Type != "handoff_request" {
			return
		}
		text, id := strings.TrimSpace(added.Item.Input), added.Item.ID
		if text == "" || id != "" && slices.Contains(c.handoffs, id) {
			return
		}
		if id != "" {
			c.handoffs = remember(c.handoffs, id)
		}
		c.relayed = remember(c.relayed, text)
		c.requestLocked(text)
	case "item/started":
		if p.Item.Type != "userMessage" || len(p.Item.Content) == 0 {
			return
		}
		match := delegated.FindStringSubmatch(p.Item.Content[0].Text)
		if match == nil {
			return
		}
		// Codex begins to work on it by itself. Kami does the work instead.
		codex, thread := c.codex, c.thread
		go func() {
			_ = codex.Call(c.ctx, "turn/interrupt", map[string]string{"threadId": thread, "turnId": p.TurnID}, nil)
		}()
		text := strings.TrimSpace(html.UnescapeString(match[1]))
		// The message can come when the person is already saying the next thing.
		if at := slices.Index(c.relayed, text); at >= 0 {
			c.relayed = slices.Delete(c.relayed, at, at+1)
			return
		}
		c.requestLocked(text)
	}
}

// requestLocked tells the device what the person asked for. ChatGPT can hand over the same words again by itself.
func (c *call) requestLocked(text string) {
	if text == "" || c.asked.text == text && c.asked.utterance == c.utterance {
		return
	}
	c.asked.text, c.asked.utterance = text, c.utterance
	c.pushLocked(Event{Type: "request", Text: text})
}

func (c *call) pushLocked(event Event) {
	event.Seq = 1
	if len(c.events) > 0 {
		event.Seq = c.events[len(c.events)-1].Seq + 1
	}
	c.events = append(c.events, event)
	if len(c.events) > maxEvents { // Captions add up, and no device is this far behind.
		c.events = append([]Event{}, c.events[maxEvents/2:]...)
	}
	close(c.changed)
	c.changed = make(chan struct{})
}

func (c *call) finish(code string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.finishLocked(code)
}

func (c *call) finishLocked(code string) {
	if !c.ended {
		c.pushLocked(Event{Type: "ended", Error: code})
		c.ended = true
	}
}

// Events waits for what comes after seq. Without news it returns nothing after a while. The
// second result is false if there is no such call.
func (c *Calls) Events(ctx context.Context, id string, seq int) ([]Event, bool) {
	call := c.find(id)
	if call == nil {
		return nil, false
	}
	wait := time.NewTimer(pollTime)
	defer wait.Stop()
	for {
		call.timer.Reset(abandoned)
		call.mu.Lock()
		news, changed, ended := []Event{}, call.changed, call.ended
		for _, event := range call.events {
			if event.Seq > seq {
				news = append(news, event)
			}
		}
		call.mu.Unlock()
		if len(news) > 0 || ended {
			return news, true
		}
		select {
		case <-changed:
		case <-wait.C:
			return news, true
		case <-ctx.Done():
			return news, true
		}
	}
}

// Speak reads an answer aloud, from its beginning if it is long.
func (c *Calls) Speak(ctx context.Context, id, text string) (found bool, err error) {
	call := c.find(id)
	if call == nil {
		return false, nil
	}
	call.mu.Lock()
	codex, thread, ended := call.codex, call.thread, call.ended
	call.mu.Unlock()
	if codex == nil || ended {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(ctx, answerTime)
	defer cancel()
	return true, codex.Call(ctx, "thread/realtime/appendSpeech", map[string]string{"threadId": thread, "text": exactly + shortened(text)}, nil)
}

// shortened ends a long text after a sentence.
func shortened(text string) string {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) <= maxSpoken {
		return text
	}
	head := string([]rune(text)[:maxSpoken])
	end := 0
	for _, mark := range []string{". ", "! ", "? ", "\n", "。", "！", "？"} {
		if at := strings.LastIndex(head, mark); at >= 0 {
			end = max(end, at+len(mark))
		}
	}
	if end > len(head)/2 {
		head = head[:end]
	}
	return strings.TrimSpace(head)
}

func (c *Calls) HangUp(id string) {
	if call := c.find(id); call != nil {
		call.end()
	}
}
