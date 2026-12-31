package httpapi

import (
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"
	"kami/plugin"
)

// streamViewPath takes which chat a client has on the screen.
const streamViewPath = "/v1/host/stream/view"

// The pictures of the browsers share one line with the answers and the lists. A picture is about 35 KB
// and a browser makes four a second, so a few browsers alone would fill a connection from far away.
const framesPerSecond = 100_000 // bytes, for all the browsers of one client together

// streamViews knows the chat on the screen of each connected client that says so.
type streamViews struct {
	mu    sync.Mutex
	chats map[string]string
}

func (v *streamViews) open(client, chat string) func() {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.chats == nil {
		v.chats = map[string]string{}
	}
	v.chats[client] = chat
	return func() { v.mu.Lock(); delete(v.chats, client); v.mu.Unlock() }
}

func (v *streamViews) look(client, chat string) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	if _, ok := v.chats[client]; !ok {
		return false
	}
	v.chats[client] = chat
	return true
}

func (v *streamViews) chat(client string) string {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.chats[client]
}

func (v *streamViews) serve(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Client string `json:"client"`
		Chat   string `json:"chat"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input) != nil || uuid.Validate(input.Client) != nil {
		writeSessionJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_view"})
		return
	}
	// A client whose stream is not open yet says it again when it opens.
	if !v.look(input.Client, input.Chat) {
		writeSessionJSON(w, http.StatusNotFound, map[string]string{"error": "stream_not_open"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// browserFrames holds back the pictures of the browsers for one client. Only the newest of each browser
// waits. Everything else that a browser says goes out at once and in its order.
type browserFrames struct {
	// shows says whether the client has this chat on the screen.
	shows   func(chat string) bool
	waiting map[string]plugin.StreamEvent
	order   []string
	held    map[string]bool // The owner uses it now, and needs to see at once what they do.
	next    time.Time
}

type browserFrame struct {
	Type    string `json:"type"`
	Chat    string `json:"agentSessionId"`
	Browser string `json:"browserSession"`
	Event   struct {
		Type string `json:"type"`
	} `json:"event"`
}

// take gives what to send now for an event.
func (f *browserFrames) take(event plugin.StreamEvent) []plugin.StreamEvent {
	var message browserFrame
	if event.Channel != "browser" || json.Unmarshal(event.Message, &message) != nil {
		return []plugin.StreamEvent{event}
	}
	key := event.InstanceID + "/" + message.Chat + "/" + message.Browser
	switch message.Type {
	case "session.held":
		if f.held == nil {
			f.held = map[string]bool{}
		}
		f.held[key] = true
	case "session.released":
		delete(f.held, key)
	case "session.removed":
		delete(f.held, key)
		f.drop(key)
	}
	switch message.Event.Type {
	case "frame":
		if !f.shows(message.Chat) {
			f.drop(key)
			return nil
		}
		if f.held[key] {
			f.drop(key)
			return []plugin.StreamEvent{event}
		}
		if f.waiting == nil {
			f.waiting = map[string]plugin.StreamEvent{}
		}
		if _, ok := f.waiting[key]; !ok {
			f.order = append(f.order, key)
		}
		f.waiting[key] = event
		return nil
	case "frame_clear":
		f.drop(key)
	case "tabs", "url":
		// The client may take its picture away after this, so an older one must not come later.
		if frame, ok := f.waiting[key]; ok {
			f.drop(key)
			return []plugin.StreamEvent{frame, event}
		}
	}
	return []plugin.StreamEvent{event}
}

func (f *browserFrames) drop(key string) {
	if _, ok := f.waiting[key]; !ok {
		return
	}
	delete(f.waiting, key)
	for i, other := range f.order {
		if other == key {
			f.order = append(f.order[:i], f.order[i+1:]...)
			return
		}
	}
}

// wait is how long until the next picture may go, and nothing if none waits.
func (f *browserFrames) wait(now time.Time) (time.Duration, bool) {
	return max(0, f.next.Sub(now)), len(f.order) > 0
}

// give takes the picture that has waited longest.
func (f *browserFrames) give(now time.Time) (plugin.StreamEvent, bool) {
	if len(f.order) == 0 || now.Before(f.next) {
		return plugin.StreamEvent{}, false
	}
	key := f.order[0]
	event := f.waiting[key]
	f.drop(key)
	f.next = now.Add(time.Duration(len(event.Message)) * time.Second / framesPerSecond)
	return event, true
}
