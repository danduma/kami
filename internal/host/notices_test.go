package host

import (
	"encoding/json"
	"slices"
	"testing"

	sessionformat "kami/harness/session"
	"kami/internal/board"
)

func TestWhatATurnSaysReachesThePhone(t *testing.T) {
	event := func(kind, data string) sessionformat.Event {
		return sessionformat.Event{Type: kind, Data: json.RawMessage(data)}
	}
	answer := event("assistant/message", `{"message":{"content":[{"type":"text","text":"Time to leave"}]}}`)
	from := func(kind string) sessionformat.Event {
		return event("user/message", `{"source":{"kind":"`+kind+`"}}`)
	}
	for _, test := range []struct {
		name   string
		events []sessionformat.Event
		want   string
	}{
		{"schedule", []sessionformat.Event{from("schedule"), answer}, "Time to leave"},
		{"background", []sessionformat.Event{from("agent-message"), answer}, "Time to leave"},
		{"user", []sessionformat.Event{from("user"), answer}, ""},
		{"user joins", []sessionformat.Event{from("schedule"), from("user"), answer}, ""},
		{"markers", []sessionformat.Event{from("schedule"), event("assistant/message", `{"message":{"content":[{"type":"text","text":"[[react:⏰]]\nTime to leave\n`+"```replies"+`\nOn my way\n`+"```"+`"}]}}`)}, "Time to leave"},
		{"only a reaction", []sessionformat.Event{from("schedule"), answer, event("assistant/message", `{"message":{"content":[{"type":"text","text":"[[react:⏰]]"}]}}`)}, "Time to leave"},
		{"notice and quiet result", []sessionformat.Event{event("user/message", `{"source":{"kind":"schedule","form":"notice"}}`), event("user/message", `{"source":{"kind":"agent-message","delivery":{"quiet":true}}}`), answer}, ""},
		{"silent", []sessionformat.Event{from("schedule")}, ""},
	} {
		if got, _ := announcement("chat", test.events, nil); got.Text != test.want || got.Reply {
			t.Errorf("%s: %+v", test.name, got)
		}
	}
	mine := event("user/message", `{"source":{"kind":"user","rpcId":"m"}}`)
	first := event("assistant/message", `{"message":{"id":"first","content":[{"type":"text","text":"I'll look"}]}}`)
	last := event("assistant/message", `{"message":{"id":"last","content":[]}}`)
	choice := event("assistant/message", `{"message":{"id":"first","content":[{"type":"text","text":"Shall I book it?\n`+"```replies"+`\nYes\nNo\n`+"```"+`"}]}}`)
	end := func(reason string) sessionformat.Event { return event("turn/end", `{"turn":1,"reason":`+reason+`}`) }
	done := end(`{"kind":"completed"}`)
	for _, test := range []struct {
		name    string
		events  []sessionformat.Event
		want    string
		replies []string
	}{
		{"answer before an empty last step", []sessionformat.Event{mine, answer, last, done}, "Time to leave", nil},
		{"offered answers", []sessionformat.Event{mine, choice, done}, "Shall I book it?", []string{"Yes", "No"}},
		{"late answer to a question", []sessionformat.Event{from("user-question-reply"), answer, done}, "Time to leave", nil},
		{"only a card", []sessionformat.Event{mine, event("tool/result", `{"message":{},"meta":{"card":{"text":"Monday or Tuesday?"}}}`), last, done}, "Monday or Tuesday?", nil},
		{"only a reaction", []sessionformat.Event{mine, event("assistant/message", `{"message":{"content":[{"type":"text","text":"[[react:🎉]]"}]}}`), done}, "🎉", nil},
		{"failed", []sessionformat.Event{mine, first, end(`{"kind":"error","error":{"message":"private"}}`)}, "I could not finish my answer.", nil},
		{"stopped by the owner", []sessionformat.Event{mine, first, end(`{"kind":"aborted","reason":{"kind":"user"}}`)}, "", nil},
		{"nothing to say", []sessionformat.Event{mine, last, done}, "", nil},
	} {
		got, news := announcement("chat", test.events, nil)
		if got.Text != test.want || news != (test.want != "") || news && !got.Reply || !slices.Equal(got.Replies, test.replies) {
			t.Errorf("%s: %+v", test.name, got)
		}
	}
	offers := map[string][]sessionformat.OfferedAnswer{"first": {{Text: "Drop it"}}}
	started := []sessionformat.Event{event("turn/start", `{"turn":1}`), from("agent-message"), choice}
	started[1].Seq, started[2].Seq = 1, 2
	if got, _ := announcement("chat", started, offers); !slices.Equal(got.Replies, []string{"Drop it"}) || got.MessageID != "first" {
		t.Errorf("the answers that the Host offers: %+v", got)
	}
}

func TestAQuestionCanBeAnsweredOnThePhone(t *testing.T) {
	ask := func(questions string) board.Notice {
		arguments, _ := json.Marshal(`{"questions":` + questions + `}`)
		rows := askedQuestions("chat", []sessionformat.Event{{Type: "tool/call", Data: json.RawMessage(`{"callId":"c","name":"ask_user_question","arguments":` + string(arguments) + `}`)}})
		if len(rows) != 1 || rows[0].Question == nil || rows[0].Question.CallID != "c" {
			t.Fatalf("%+v", rows)
		}
		return rows[0]
	}
	if got := ask(`[{"id":"day","question":"Which day?","options":[{"label":"Monday"},{"label":"Tuesday"}]}]`); got.Question.ID != "day" || !slices.Equal(got.Replies, []string{"Monday", "Tuesday"}) {
		t.Errorf("%+v", got)
	}
	for _, questions := range []string{`[{"id":"a","question":"Which day?"},{"id":"b","question":"Where?"}]`, `[{"id":"a","question":"Which days?","multi_select":true,"options":[{"label":"Monday"}]}]`} {
		if got := ask(questions); got.Question.ID != "" || got.Replies != nil {
			t.Errorf("a notification cannot hold this: %+v", got)
		}
	}
}
