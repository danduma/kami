package cliagent

import (
	"fmt"
	"testing"

	"kami/enginebridge"
)

// Who follows a turn hears when the agent has read a correction, with what it had said until
// then. What it says from there on belongs to the correction, also if its proof comes late.
func TestTheTurnTellsWhenACorrectionIsRead(t *testing.T) {
	said := func(id, text string) string {
		return fmt.Sprintf(`{"out":{"method":"item/completed","params":{"threadId":"fixture","turnId":"turn-one","item":{"type":"agentMessage","id":%q,"text":%q}}}}`+"\n", id, text)
	}
	delta := func(id, text string) string {
		return fmt.Sprintf(`{"out":{"method":"item/agentMessage/delta","params":{"threadId":"fixture","turnId":"turn-one","itemId":%q,"delta":%q}}}`+"\n", id, text)
	}
	tail := delta("one", "I look.") + said("one", "I look.") + fmt.Sprintf(`{"in":{"id":4,"jsonrpc":"2.0","method":"turn/steer","params":{"clientUserMessageId":"$second","expectedTurnId":"turn-one","input":[{"type":"text","text":%q,"text_elements":[]}],"threadId":"fixture"}}}
{"out":{"id":4,"result":{"turnId":"turn-one"}}}
%s{"out":{"method":"item/completed","params":{"threadId":"fixture","turnId":"turn-one","item":{"type":"userMessage","id":"user-two","clientId":"$second"}}}}
%s%s`, renderText(input("correction")), delta("answer", "Do"), delta("answer", "ne."), endTurn)
	e, _ := testEngine(t, t.TempDir(), fixture(t, startTurn(renderText(input("work")), tail)))
	s := newSession(t, e)
	first, err := s.Submit(t.Context(), input("work"))
	if err != nil {
		t.Fatal(err)
	}
	work, err := s.Subscribe(t.Context(), first)
	if err != nil {
		t.Fatal(err)
	}
	defer work.Cancel()
	waitApplied(t, s, first)
	d, err := s.(enginebridge.BoundarySession).Deliver(t.Context(), input("correction"))
	if err != nil {
		t.Fatal(err)
	}
	second := enginebridge.RunRef{Session: d.Session, Handle: d.Handle}
	correction, err := s.Subscribe(t.Context(), second)
	if err != nil {
		t.Fatal(err)
	}
	defer correction.Cancel()
	await(t, s, second)
	joined := false
	for event := range work.Events {
		if event.Type == "joined" {
			joined = event.Message == second.Handle && event.Text == "I look."
		}
	}
	if !joined {
		t.Fatal("the turn did not tell of the correction")
	}
	text := ""
	for event := range correction.Events {
		if event.Type == "text.delta" {
			text += event.Text
		}
	}
	if text != "Done." {
		t.Fatalf("the correction got %q", text)
	}
}
