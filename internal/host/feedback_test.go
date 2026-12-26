package host

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/harness/clock"
	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/internal/httpapi"
	"kami/internal/proactive"
)

// The owner turns down a message with a button. The next run of the background Agent has
// their words and the message, before any rule is made of it.
func TestFeedbackOnAMessageReachesTheNextRun(t *testing.T) {
	root, main, model := t.TempDir(), uuid.NewString(), &mutingModel{}
	backend := httptest.NewServer(model)
	t.Cleanup(backend.Close)
	d, travel := openMemoryDesk(t, root, main, backend.URL)
	d.turn(t, true)
	run := func(answer []any) string {
		t.Helper()
		model.mu.Lock()
		model.background = answer
		model.mu.Unlock()
		d.run(t, backgroundText("")) // The model above gives the answer.
		d.arrived(t)
		background, _ := model.told()
		return background
	}
	run(backgroundCall("message_owner", ownerMessage("Was this your OpenAI sign-in?", map[string]any{"topic": "travel", "important": false})))
	sent, err := d.b.learning.List(t.Context(), clock.Now())
	if err != nil || len(sent) != 1 {
		t.Fatalf("%+v %v", sent, err)
	}
	message := sent[0].Sources[0].ChatMessageID

	server := httptest.NewServer(httpapi.NewNativeHostHTTP(d.native, httpapi.NativeWorkerHTTPOptions{OwnerFeedback: d.b.recordFeedback}))
	t.Cleanup(server.Close)
	put := func(message, body string, want int) {
		t.Helper()
		request, _ := http.NewRequestWithContext(t.Context(), http.MethodPut, server.URL+"/v1/sessions/"+travel+"/messages/"+message+"/feedback", strings.NewReader(body))
		response, err := server.Client().Do(request)
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
		if response.StatusCode != want {
			t.Fatalf("%s: %d, want %d", body, response.StatusCode, want)
		}
	}
	list := func() (rows []feedbackRow) {
		t.Helper()
		w := httptest.NewRecorder()
		d.b.withFeedback(http.NotFoundHandler()).ServeHTTP(w, httptest.NewRequestWithContext(t.Context(), http.MethodGet, feedbackPath, nil))
		var out struct{ Feedback []feedbackRow }
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		return out.Feedback
	}
	put(message, `{"verdict":"never"}`, http.StatusBadRequest)
	put(message, `{}`, http.StatusBadRequest)
	put("no-such-message", `{"verdict":"stop"}`, http.StatusNotFound)
	put(message, `{"verdict":"poor"}`, http.StatusNoContent)
	put(message, `{"verdict":"stop","note":" I signed in through you. "}`, http.StatusNoContent)
	rows := list()
	if len(rows) != 1 || rows[0].Verdict != proactive.Stop || rows[0].Note != "I signed in through you." || !rows[0].Unasked || rows[0].Text == "" {
		t.Fatalf("%+v", rows)
	}
	if told := run(nil); !strings.Contains(told, "I signed in through you.") || !strings.Contains(told, `\"verdict\":\"stop\"`) {
		t.Fatal("the Agent was not told what the owner said")
	}
	put(message, `{"verdict":""}`, http.StatusNoContent)
	if rows := list(); len(rows) != 0 {
		t.Fatalf("feedback that was taken back is still there: %+v", rows)
	}
}

func TestMessageOfNamesTheWholeAnswer(t *testing.T) {
	event := func(seq uint64, kind, data string) sessionformat.Event {
		return sessionformat.Event{Type: kind, Seq: seq, Data: json.RawMessage(data)}
	}
	events := []sessionformat.Event{
		event(1, "turn/start", `{"turn":1}`),
		event(2, "user/message", `{"id":"relay","source":{"kind":"agent-message"}}`),
		event(3, "assistant/message", `{"message":{"id":"first","content":[{"type":"tool-call","name":"web_search"}]}}`),
		event(4, "assistant/message", `{"message":{"id":"second","content":[{"type":"text","text":"The answer"}]}}`),
		event(5, "turn/end", `{}`),
		event(6, "turn/start", `{"turn":2}`),
		event(7, "assistant/message", `{"message":{"id":"third","content":[{"type":"text","text":"Another"}]}}`),
	}
	forgotten := &sessionformat.ForgottenCuts{Seqs: map[uint64]sessionformat.ForgottenCut{4: {}}}
	for _, test := range []struct {
		id, text string
		cuts     *sessionformat.ForgottenCuts
		found    bool
	}{{"first", "The answer", nil, true}, {"third", "Another", nil, true}, {"first", "", forgotten, true}, {"relay", "", nil, false}, {"none", "", nil, false}} {
		if text, found := messageOf(events, test.cuts, test.id); text != test.text || found != test.found {
			t.Errorf("%s: %q %v", test.id, text, found)
		}
	}
}

func TestForgettingReachesTheFeedback(t *testing.T) {
	store := &proactive.FeedbackStore{Path: filepath.Join(t.TempDir(), "feedback.json")}
	note := "This is enough. I moved away from " + oldAddress + "."
	if err := store.Set(t.Context(), proactive.Feedback{SessionID: "chat", ChatMessageID: "message", Verdict: proactive.Stop, Note: note, At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	phrases, err := memory.NewPhrases([]string{oldAddress})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.ForgetApproved(phrases, nil); err != memory.ErrChanged {
		t.Fatalf("something went that the owner did not see: %v", err)
	}
	cuts, err := store.PreviewForget(phrases)
	if err != nil || len(cuts) != 1 {
		t.Fatalf("%+v %v", cuts, err)
	}
	if _, err := store.ForgetApproved(phrases, cuts); err != nil {
		t.Fatal(err)
	}
	if rows, err := store.List(); err != nil || len(rows) != 1 || rows[0].Verdict != proactive.Stop || strings.Contains(rows[0].Note, oldAddress) {
		t.Fatalf("%+v %v", rows, err)
	}
}

// Without this the Agent asked the owner about the sign-in that they had just done in Kami.
func TestTheAgentKnowsTheOwnersSignIns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "own-sign-ins.json")
	signIns := &ownSignIns{path: path}
	if len(signIns.section()) != 0 {
		t.Fatal("there is something to tell before any sign-in")
	}
	signIns.add("ChatGPT")
	signIns = &ownSignIns{path: path} // Alerts can be read after a restart.
	if section := signIns.section(); len(section) != 1 || !strings.Contains(section[0].Text, `"service":"ChatGPT"`) {
		t.Fatalf("%+v", section)
	}
	old := []ownSignIn{{"Old", clock.Now().Add(-ownSignInsShown - time.Hour)}, {"New", clock.Now()}}
	if rows := recentSignIns(old); len(rows) != 1 || rows[0].Service != "New" {
		t.Fatalf("%+v", rows)
	}
}
