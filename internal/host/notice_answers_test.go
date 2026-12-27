package host

import (
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"kami/harness/clock"
	sessionformat "kami/harness/session"
	"kami/internal/proactive"
)

// A sign-in alert is in its topic and has a line in the main chat. One tap in the main chat
// settles both, and the background Agent learns that the owner wants no more of them.
func TestATappedAnswerSettlesTheMessageInEveryChat(t *testing.T) {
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
	const mine, never = "That sign-in was me, drop it", "Never tell me about OpenAI sign-ins again"
	run(backgroundCall("message_owner", ownerMessage("Was this your OpenAI sign-in?", map[string]any{"topic": "travel",
		"answers": []map[string]any{{"text": mine}, {"text": never, "stop": true}}})))
	if _, chat := model.told(); !strings.Contains(chat, never) || !strings.Contains(chat, "as buttons below your message") {
		t.Fatalf("the chat does not know its buttons: %s", chat)
	}
	marks := func(chat string) sessionformat.ChatMarks {
		t.Helper()
		artifact, err := d.native.SessionArtifact(t.Context(), chat)
		if err != nil {
			t.Fatal(err)
		}
		marks, err := sessionformat.FoldChatMarks(artifact.Events)
		if err != nil {
			t.Fatal(err)
		}
		return marks
	}
	for _, chat := range []string{travel, main} {
		if offers := marks(chat).Offers; len(offers) != 1 {
			t.Fatalf("chat %s offers %+v", chat, offers)
		}
	}

	runtime, open := d.native.Session(main)
	if !open {
		t.Fatal("the main chat is closed")
	}
	if _, err := runtime.SubmitText(t.Context(), never); err != nil {
		t.Fatal(err)
	}
	picked := func(chat string) bool {
		return slices.ContainsFunc(marks(chat).Choices, func(c sessionformat.MessageChoice) bool { return c.Option == never })
	}
	eventually(t, "both chats show the answer", func() bool { return picked(main) && picked(travel) })
	eventually(t, "the wish is saved", func() bool {
		rows, err := d.b.feedback.List()
		return err == nil && len(rows) == 1 && rows[0].Verdict == proactive.Stop && rows[0].Note == never && rows[0].SessionID == main
	})
	if rows, err := d.b.learning.List(t.Context(), clock.Now()); err != nil || len(rows) != 1 || rows[0].Outcome != proactive.Answered {
		t.Fatalf("%+v %v", rows, err)
	}
	told := run(nil)
	for _, want := range []string{`\"answer\":\"` + never, `\"verdict\":\"stop\"`, "Do not add an exception"} {
		if !strings.Contains(told, want) {
			t.Errorf("the Agent that sends is not told %s", want)
		}
	}
}
