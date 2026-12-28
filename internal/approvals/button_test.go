package approvals

import (
	"context"
	"errors"
	"testing"
	"time"

	"kami/internal/cards"
)

// A change of Kami itself waits for the button, whatever else the owner has allowed.
func TestOnlyTheOwnersButtonAllowsSomeChanges(t *testing.T) {
	d := openDesk(t, t.TempDir()+"/approvals.sqlite", nil)
	made := make(chan string, 1)
	d.RegisterButtonOnly("kami.install", func(_ context.Context, r Request) (string, error) {
		made <- r.AnsweredBy
		return "Installed.", nil
	})
	// These do not change it, in whatever order somebody registers them.
	d.RegisterEdit("kami.install", func(r Request, _ cards.DraftText) (Card, error) { return r.Card, nil })
	d.RegisterLasting("kami.install", func(Request) (Lasting, bool) { return Lasting{What: "install", Name: "Install"}, true })
	d.start()
	if err := d.SetTypedYes(true); err != nil {
		t.Fatal(err)
	}
	draft := Draft{Kind: "kami.install", Origin: Origin{Chat: "chat", TaskIDs: []string{"task"}}, Card: Card{Title: "Install this change?"}}
	r := d.ask(draft)
	if _, answered, err := d.AnswerTyped("chat", "yes", time.Now().Add(time.Second)); err != nil || answered {
		t.Fatalf("a typed yes allowed it: %v", err)
	}
	if _, err := d.AnswerAlways(r.ID, r.Hash, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("it was allowed for always: %v", err)
	}
	if _, err := d.AnswerEdited(r.ID, r.Hash, cards.DraftText{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("an edited card allowed it: %v", err)
	}
	// What was allowed earlier in the same words does not count either.
	if _, err := d.db.Exec("INSERT INTO standing(id,task,connection,what,name,message,granted) VALUES('s','task','','install','Install',0,1)"); err != nil {
		t.Fatal(err)
	}
	d.ask(draft)
	shared := draft
	shared.Shared = &Shared{Channel: "c", Place: "Team", Sender: "ann", Person: "Ann"}
	asked := d.ask(shared)
	if _, err := d.AnswerByPerson(asked.ID, asked.Hash, true); !errors.Is(err, ErrInvalid) {
		t.Fatalf("another person allowed it: %v", err)
	}
	select {
	case by := <-made:
		t.Fatalf("it was made after an answer by %q", by)
	default:
	}
	if _, err := d.Answer(r.ID, r.Hash, true); err != nil {
		t.Fatal(err)
	}
	if by := <-made; by != ByButton {
		t.Fatalf("it was made after an answer by %q", by)
	}
}
