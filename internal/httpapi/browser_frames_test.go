package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kami/plugin"
)

const viewer = "10000000-0000-4000-8000-000000000001"

func browserEvent(chat, browser, kind, data string) plugin.StreamEvent {
	return plugin.StreamEvent{InstanceID: "b", Channel: "browser", Message: json.RawMessage(fmt.Sprintf(`{"type":"session.event","agentSessionId":%q,"browserSession":%q,"event":{"type":%q,"data":%q}}`, chat, browser, kind, data))}
}
func sentKinds(events []plugin.StreamEvent) string {
	kinds := []string{}
	for _, event := range events {
		var message struct{ Event struct{ Type, Data string } }
		_ = json.Unmarshal(event.Message, &message)
		kinds = append(kinds, message.Event.Type+message.Event.Data)
	}
	return strings.Join(kinds, " ")
}

func TestOnlyPicturesOfTheChatOnTheScreenGoOutAndTheNewestOfEachBrowser(t *testing.T) {
	frames := browserFrames{shows: func(chat string) bool { return chat == "seen" }}
	now := time.Now()
	if out := frames.take(browserEvent("other", "x", "frame", "1")); len(out) != 0 {
		t.Fatal("a picture of a chat that nobody looks at", sentKinds(out))
	}
	if out := sentKinds(frames.take(browserEvent("other", "x", "command", ""))); out != "command" {
		t.Fatal("what a browser does is always told:", out)
	}
	big := strings.Repeat("a", 50_000)
	for _, data := range []string{"old" + big, "new" + big} {
		frames.take(browserEvent("seen", "x", "frame", data))
	}
	frames.take(browserEvent("seen", "y", "frame", "y"))
	event, ok := frames.give(now)
	if !ok || !strings.HasPrefix(sentKinds([]plugin.StreamEvent{event}), "framenew") {
		t.Fatal("the newest one goes at once", ok)
	}
	if _, ok := frames.give(now); ok {
		t.Fatal("the next one waits for its turn")
	}
	if wait, ok := frames.wait(now); !ok || wait < 400*time.Millisecond || wait > time.Second {
		t.Fatal(wait, ok)
	}
	if event, ok = frames.give(now.Add(time.Second)); !ok || sentKinds([]plugin.StreamEvent{event}) != "framey" {
		t.Fatal("the other browser is not forgotten", ok)
	}
	if _, ok := frames.wait(now); ok {
		t.Fatal("nothing waits")
	}
}

func TestAPictureNeverComesAfterItsPageIsGone(t *testing.T) {
	frames := browserFrames{shows: func(string) bool { return true }}
	frames.take(browserEvent("c", "x", "frame", "1"))
	if out := sentKinds(frames.take(browserEvent("c", "x", "url", ""))); out != "frame1 url" {
		t.Fatal(out)
	}
	frames.take(browserEvent("c", "x", "frame", "2"))
	if out := sentKinds(frames.take(browserEvent("c", "x", "frame_clear", ""))); out != "frame_clear" {
		t.Fatal(out)
	}
	if _, ok := frames.give(time.Now()); ok {
		t.Fatal("cleared")
	}
	frames.take(plugin.StreamEvent{InstanceID: "b", Channel: "browser", Message: json.RawMessage(`{"type":"session.held","agentSessionId":"c","browserSession":"x"}`)})
	if out := sentKinds(frames.take(browserEvent("c", "x", "frame", "3"))); out != "frame3" {
		t.Fatal("the owner uses it and sees every picture:", out)
	}
}

func TestAClientSaysWhichChatItShows(t *testing.T) {
	views := &streamViews{}
	put := func(body string) int {
		out := httptest.NewRecorder()
		views.serve(out, httptest.NewRequest(http.MethodPut, streamViewPath, strings.NewReader(body)))
		return out.Code
	}
	look := `{"client":"` + viewer + `","chat":"b"}`
	if code := put(look); code != http.StatusNotFound {
		t.Fatal("no stream yet", code)
	}
	leave := views.open(viewer, "a")
	if code := put(look); code != http.StatusNoContent || views.chat(viewer) != "b" {
		t.Fatal(code, views.chat(viewer))
	}
	if code := put(`{"client":"nobody"}`); code != http.StatusBadRequest {
		t.Fatal(code)
	}
	leave()
	if len(views.chats) != 0 {
		t.Fatal("it is forgotten with its stream")
	}
}
