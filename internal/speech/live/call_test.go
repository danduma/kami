package live

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"kami/internal/speech/failure"
)

// codex answers as codex 0.180.0 did on a real call.
type codex struct {
	notify func(string, json.RawMessage)
	refuse error
	mu     sync.Mutex
	calls  []string
	params map[string]string
	ended  chan struct{}
}

func (c *codex) Ended() <-chan struct{} { return c.ended }
func (c *codex) Call(_ context.Context, method string, params, result any) error {
	data, _ := json.Marshal(params)
	c.mu.Lock()
	c.calls = append(c.calls, method)
	c.params[method] = string(data)
	c.mu.Unlock()
	switch method {
	case "thread/start":
		return json.Unmarshal([]byte(`{"thread":{"id":"T"}}`), result)
	case "thread/realtime/start":
		if c.refuse != nil {
			return c.refuse
		}
		c.notify("thread/realtime/sdp", json.RawMessage(`{"threadId":"T","sdp":"v=0 answer"}`))
	}
	return nil
}
func (c *codex) did(method string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	params, found := c.params[method]
	return params, found
}

func calls(t *testing.T, refuse error) (*Calls, *codex) {
	c := &codex{params: map[string]string{}, ended: make(chan struct{}), refuse: refuse}
	all := New(func(ctx context.Context, notify func(string, json.RawMessage), work func(context.Context, Codex, string) error) error {
		c.notify = notify
		return work(ctx, c, "/empty")
	})
	t.Cleanup(all.Close)
	return all, c
}

func eventually(t *testing.T, what string, done func() bool) {
	for deadline := time.Now().Add(5 * time.Second); !done(); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal(what)
		}
	}
}

func TestCallPassesOnRequestsAndReadsAnswers(t *testing.T) {
	all, c := calls(t, nil)
	id, sdp, err := all.Start(t.Context(), Start{SDP: "v=0 offer", Name: "Ada", Language: "de", Last: strings.Repeat("ä", maxContext+5)})
	if err != nil || sdp != "v=0 answer" || !all.Busy() {
		t.Fatalf("%q %v", sdp, err)
	}
	if params, _ := c.did("thread/realtime/start"); !strings.Contains(params, "voice of Ada") || !strings.Contains(params, "v=0 offer") || strings.Count(params, "ä") != maxContext {
		t.Errorf("start: %.300s", params)
	}
	say := func(method, params string) { c.notify(method, json.RawMessage(params)) }
	hand := `{"threadId":"T","turnId":"U","item":{"type":"userMessage","content":[{"text":"<realtime_delegation>\n  <input>Milk &amp; coffee, please.</input>\n</realtime_delegation>"}]}}`
	say("thread/realtime/transcript/delta", `{"threadId":"T","role":"user","delta":"Milk "}`)
	say("thread/realtime/transcript/delta", `{"threadId":"T","role":"user","delta":"& coffee"}`)
	say("thread/realtime/transcript/delta", `{"threadId":"other","role":"user","delta":"no"}`)
	say("item/started", hand)
	say("item/started", hand) // ChatGPT tries again by itself.
	say("thread/realtime/transcript/done", `{"threadId":"T","role":"user","text":" Milk & coffee, please."}`)
	events, found := all.Events(t.Context(), id, 0)
	got, _ := json.Marshal(events)
	want := `[{"seq":1,"type":"caption","role":"user","text":"Milk "},{"seq":2,"type":"caption","role":"user","text":"Milk \u0026 coffee"},` +
		`{"seq":3,"type":"request","text":"Milk \u0026 coffee, please."},{"seq":4,"type":"caption","role":"user","text":"Milk \u0026 coffee, please.","final":true}]`
	if !found || string(got) != want {
		t.Errorf("events:\n%s\n%s", got, want)
	}
	eventually(t, "Codex goes on with the request", func() bool { params, _ := c.did("turn/interrupt"); return strings.Contains(params, `"U"`) })
	// The same words said again are another request.
	say("thread/realtime/transcript/delta", `{"threadId":"T","role":"user","delta":"Milk"}`)
	say("item/started", hand)
	if events, _ = all.Events(t.Context(), id, 5); len(events) != 1 || events[0].Type != "request" {
		t.Errorf("said twice: %+v", events)
	}
	if found, err := all.Speak(t.Context(), id, "It is on the list."); !found || err != nil {
		t.Errorf("speak: %v %v", found, err)
	}
	if params, _ := c.did("thread/realtime/appendSpeech"); !strings.Contains(params, `exactly as written, every sentence:\nIt is on the list.`) {
		t.Error(params)
	}
	all.HangUp(id)
	eventually(t, "still on the call", func() bool { return !all.Busy() })
	if events, _ = all.Events(t.Context(), id, 6); len(events) != 1 || events[0].Type != "ended" || events[0].Error != "" {
		t.Errorf("hung up: %+v", events)
	}
	if _, stopped := c.did("thread/realtime/stop"); !stopped {
		t.Error("ChatGPT was not told")
	}
}

func TestRequestIsHandedOverOnce(t *testing.T) {
	all, c := calls(t, nil)
	id, _, err := all.Start(t.Context(), Start{SDP: "v=0 offer"})
	if err != nil {
		t.Fatal(err)
	}
	if params, _ := c.did("thread/realtime/start"); !strings.Contains(params, `"delegationAckFiller":true`) {
		t.Errorf("start: %.300s", params)
	}
	say := func(method, params string) { c.notify(method, json.RawMessage(params)) }
	hand := func(id, text string) string {
		return `{"threadId":"T","item":{"type":"handoff_request","handoff_id":"` + id + `","input_transcript":"` + text + `","content":"none"}}`
	}
	relay := func(turn, text string) string {
		return `{"threadId":"T","turnId":"` + turn + `","item":{"type":"userMessage","content":[{"text":"<realtime_delegation><input>` + text + `</input></realtime_delegation>"}]}}`
	}
	person := `{"threadId":"T","role":"user","delta":"…"}`
	done := `{"threadId":"T","role":"user","text":"…"}`
	say("thread/realtime/transcript/delta", person)
	say("thread/realtime/itemAdded", `{"threadId":"T","item":{"type":"message","content":[{"text":"small talk"}]}}`)
	say("thread/realtime/itemAdded", hand("h1", "Buy milk."))
	say("thread/realtime/itemAdded", hand("h1", "Buy milk."))
	say("thread/realtime/transcript/done", done)
	// The person goes on before Codex repeats the first request as a message.
	say("thread/realtime/transcript/delta", person)
	say("item/started", relay("U1", "Buy milk."))
	say("thread/realtime/itemAdded", hand("h2", "And tea."))
	say("item/started", relay("U2", "And tea."))
	say("thread/realtime/transcript/done", done)
	// A handoff that is only told as a message counts too, and so do the same words said again.
	say("thread/realtime/transcript/delta", person)
	say("item/started", relay("U3", "And tea."))
	events, _ := all.Events(t.Context(), id, 0)
	var asked []string
	for _, event := range events {
		if event.Type == "request" {
			asked = append(asked, event.Text)
		}
	}
	if strings.Join(asked, "|") != "Buy milk.|And tea.|And tea." {
		t.Errorf("asked: %q", asked)
	}
	eventually(t, "Codex goes on with a request", func() bool { params, _ := c.did("turn/interrupt"); return strings.Contains(params, `"U`) })
}

func TestCallsThatFail(t *testing.T) {
	all, _ := calls(t, failure.New(failure.Limit, "no more"))
	if _, _, err := all.Start(t.Context(), Start{SDP: "v=0"}); failure.Code(err, "") != failure.Limit || all.Busy() {
		t.Errorf("refused: %v", err)
	}
	all, c := calls(t, nil)
	id, _, err := all.Start(t.Context(), Start{SDP: "v=0"})
	if err != nil {
		t.Fatal(err)
	}
	next, _, err := all.Start(t.Context(), Start{SDP: "v=0"})
	if _, found := all.Events(t.Context(), id, 0); found || err != nil || next == id {
		t.Errorf("the call before goes on: %v", err)
	}
	close(c.ended)
	events, _ := all.Events(t.Context(), next, 0)
	if len(events) != 1 || events[0].Error != failure.Unavailable {
		t.Errorf("Codex stopped: %+v", events)
	}
}

func TestLongAnswersEndAfterASentence(t *testing.T) {
	long := strings.Repeat("This is a sentence. ", 200)
	if got := shortened(long); len(got) > maxSpoken || !strings.HasSuffix(got, "sentence.") {
		t.Errorf("%d …%s", len(got), got[len(got)-20:])
	}
	if got := shortened(strings.Repeat("字", 3000)); len([]rune(got)) != maxSpoken {
		t.Error(len([]rune(got)))
	}
}
