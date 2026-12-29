package connectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/cards"
)

type letterBook struct {
	wrong error
	sent  []string
}

func (b *letterBook) Ready(context.Context, json.RawMessage) error { return b.wrong }
func (b *letterBook) Sent(_ context.Context, about json.RawMessage, to, _ string) error {
	b.sent = append(b.sent, string(about)+" "+to)
	return nil
}

func TestALetterIsADraftWithItsFiles(t *testing.T) {
	d := calendarDesk(t, Ask)
	book := &letterBook{}
	d.UseLetters(book)
	letter := Letter{To: "office@korn.test", Subject: "Rechnung 2026-0007 · Tinta", Text: "Guten Tag,\n\nanbei die Rechnung.", Files: []LetterFile{{"2026-0007 Tänzer.pdf", "application/pdf", []byte(strings.Repeat("%PDF", 50))}, {"2026-0007.xml", "application/xml", []byte("<x/>")}}, About: json.RawMessage(`{"paper":"p1"}`)}
	text, err := d.Send(t.Context(), mine("main"), letter)
	if err != nil || text != approvals.WaitText {
		t.Fatal(text, err)
	}
	waiting, err := d.approvals.WaitingIn("main")
	if err != nil || len(waiting) != 1 {
		t.Fatal(waiting, err)
	}
	draft, ok := WaitingDraft(waiting[0])
	if !ok || draft.DraftText != (cards.DraftText{To: letter.To, Subject: letter.Subject, Body: letter.Text}) || !reflect.DeepEqual(draft.Attachments, []string{"2026-0007 Tänzer.pdf", "2026-0007.xml"}) {
		t.Fatalf("%+v %v", draft, ok)
	}
	edited := draft.DraftText
	edited.To = "ann@korn.test"
	if _, err := d.approvals.AnswerEdited(draft.ID, draft.Hash, edited); err != nil {
		t.Fatal(err)
	}
	if done := d.reported(t, approvals.Done); !strings.Contains(done.Outcome, "that is noted") {
		t.Fatalf("%+v", done)
	}
	if !reflect.DeepEqual(book.sent, []string{`{"paper":"p1"} ann@korn.test`}) {
		t.Fatal(book.sent)
	}
	var body struct{ Raw string }
	if err := json.Unmarshal([]byte(strings.TrimPrefix(d.changes[0], "POST ")), &body); err != nil {
		t.Fatal(err)
	}
	raw, err := base64.URLEncoding.DecodeString(body.Raw)
	if err != nil || !strings.Contains(string(raw), "To: <ann@korn.test>") || !strings.Contains(string(raw), "JVBERiVQREYl") {
		t.Fatal(string(raw), err)
	}
	// What waited too long does not go out.
	if _, err := d.Send(t.Context(), mine("main"), letter); err != nil {
		t.Fatal(err)
	}
	book.wrong = errors.New("2026-0007 is not open any more")
	d.allow(t, d.waiting(t))
	if failed := d.reported(t, approvals.Failed); !strings.Contains(failed.Outcome, "not open any more") || len(d.changes) != 1 || len(book.sent) != 1 {
		t.Fatalf("%+v %v", failed, d.changes)
	}
}
