package approvals

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kami/internal/cards"
)

// lastingDesk can allow always what has the same first line, except for a payment.
func lastingDesk(d *desk) *desk {
	d.RegisterLasting("send", func(r Request) (Lasting, bool) {
		to, _, _ := strings.Cut(string(r.Payload), "\n")
		return Lasting{What: Same(r.Connection, to), Name: to, Message: true}, to != "pay"
	})
	d.RegisterEdit("send", func(r Request, text cards.DraftText) (Card, error) {
		card := r.Card
		card.Payload, card.Detail = []byte(text.To+"\n"+text.Body), text.Body
		return card, nil
	})
	d.Service.Register("send", d.send)
	return d
}

func forTasks(to string, tasks ...string) Draft {
	return Draft{Kind: "send", Origin: Origin{Chat: "work", Connection: "mail", TaskIDs: tasks}, Card: Card{Title: "Send it?", Payload: []byte(to + "\nhello")}}
}

func (d *desk) always(r Request, text *cards.DraftText) Request {
	d.t.Helper()
	r, err := d.AnswerAlways(r.ID, r.Hash, text)
	if err != nil || r.State == Waiting {
		d.t.Fatal(r, err)
	}
	if done := <-d.reports; done.ID != r.ID || done.State != Done {
		d.t.Fatalf("%+v", done)
	}
	return r
}

func TestWhatIsAllowedAlwaysHoldsForThatTaskAndThatWorkOnly(t *testing.T) {
	d := lastingDesk(newDesk(t, nil))
	first := d.ask(forTasks("robin", "morning"))
	d.always(first, nil)
	// The same answer again changes nothing, and a different one comes too late.
	if _, err := d.AnswerAlways(first.ID, first.Hash, nil); err != nil {
		t.Fatal(err)
	}
	next, err := d.Create(forTasks("robin", "morning"))
	if err != nil || next.State != Allowed || next.AnsweredBy != ByStanding || next.WaitText() == WaitText {
		t.Fatalf("%+v %v", next, err)
	}
	if done := <-d.reports; done.ID != next.ID || done.State != Done || done.AnsweredBy != ByStanding || done.AnsweredAt == 0 {
		t.Fatalf("%+v", done)
	}
	list, err := d.Answered(1<<60, "", 10)
	if err != nil || len(list) != 2 {
		t.Fatal(list, err)
	}
	other := forTasks("robin", "morning")
	other.Connection = "other mail"
	shared := forTasks("robin", "morning")
	shared.Shared = &Shared{Channel: "group", Person: "Sam"}
	for name, draft := range map[string]Draft{
		"somebody else": forTasks("sam", "morning"), "another task": forTasks("robin", "evening"), "two tasks, one allowed": forTasks("robin", "morning", "evening"),
		"no task": forTasks("robin"), "a task that is gone": forTasks("robin", ""), "another account": other, "asked in a shared chat": shared,
	} {
		if r, err := d.Create(draft); err != nil || r.State != Waiting || r.WaitText() != draft.WaitText() {
			t.Errorf("%s: %+v %v", name, r, err)
		}
	}
}

func TestWhatPaysIsNeverAllowedAlways(t *testing.T) {
	d := lastingDesk(newDesk(t, nil))
	for _, draft := range []Draft{forTasks("pay", "morning"), forTasks("robin"), forTasks("robin", "morning", "")} {
		r := d.ask(draft)
		answer := httptest.NewRecorder()
		d.Handler().ServeHTTP(answer, httptest.NewRequest("POST", Path+"/"+r.ID, strings.NewReader(`{"allow":true,"always":true,"hash":"`+r.Hash+`"}`)))
		if answer.Code != http.StatusBadRequest || d.state(r.ID).State != Waiting {
			t.Fatal(answer.Code, answer.Body, d.state(r.ID).State)
		}
	}
	if list, err := d.Standing(); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
}

func TestAnEditedMessageIsAllowedForThePeopleWhoGotIt(t *testing.T) {
	d := lastingDesk(newDesk(t, nil))
	r := d.ask(forTasks("robin", "morning"))
	d.always(r, &cards.DraftText{To: "sam", Body: "hello Sam"})
	if r, err := d.Create(forTasks("robin", "morning")); err != nil || r.State != Waiting {
		t.Fatalf("%+v %v", r, err)
	}
	if r, err := d.Create(forTasks("sam", "morning")); err != nil || r.State != Allowed {
		t.Fatalf("%+v %v", r, err)
	}
}

func TestTheOwnerCanEndWhatIsAllowedAlways(t *testing.T) {
	d := lastingDesk(newDesk(t, nil))
	d.always(d.ask(forTasks("robin", "morning", "evening")), nil)
	list, err := d.Standing()
	if err != nil || len(list) != 2 || list[0].Task != "morning" || list[0].Name != "robin" || !list[0].Message || list[0].Granted == 0 {
		t.Fatalf("%+v %v", list, err)
	}
	for range 2 { // Again is not an error.
		answer := httptest.NewRecorder()
		d.Handler().ServeHTTP(answer, httptest.NewRequest("DELETE", Path+"/standing/"+list[0].ID, nil))
		if answer.Code != http.StatusOK {
			t.Fatal(answer.Code, answer.Body)
		}
	}
	d = lastingDesk(d.reopen())
	d.start()
	if r, err := d.Create(forTasks("robin", "morning")); err != nil || r.State != Waiting {
		t.Fatalf("%+v %v", r, err)
	}
	if r, err := d.Create(forTasks("robin", "evening")); err != nil || r.State != Allowed {
		t.Fatalf("%+v %v", r, err)
	}
	// Work that is taken back leaves it alone, and a connection that may only read ends it.
	for _, which := range []Origin{{Chat: "work", Connection: "mail"}, {Connection: "other"}} {
		if err := d.Withdraw(which, "why"); err != nil {
			t.Fatal(err)
		}
		if list, err := d.Standing(); err != nil || len(list) != 1 {
			t.Fatal(list, err)
		}
	}
	if err := d.Withdraw(Origin{Connection: "mail"}, "It only reads now."); err != nil {
		t.Fatal(err)
	}
	if list, err := d.Standing(); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
}

// everywhereDesk can allow everything but a payment in all of the owner's work.
func everywhereDesk(d *desk) *desk {
	d.RegisterLasting("send", func(r Request) (Lasting, bool) {
		return Lasting{What: Same("notes", r.Connection), Name: "notes", Everywhere: true}, !strings.HasPrefix(string(r.Payload), "pay")
	})
	d.Service.Register("send", d.send)
	return d
}

func TestWhatIsAllowedEverywhereNeedsNoScheduledTask(t *testing.T) {
	d := everywhereDesk(newDesk(t, nil))
	if allowed, err := d.Allows(forTasks("robin")); err != nil || allowed {
		t.Fatal("before the owner said so", allowed, err)
	}
	d.always(d.ask(forTasks("robin")), nil)
	list, err := d.Standing()
	if err != nil || len(list) != 1 || !list[0].Everywhere || list[0].Task != "" || list[0].Name != "notes" {
		t.Fatalf("%+v %v", list, err)
	}
	for name, draft := range map[string]Draft{"a chat": forTasks("sam"), "a task": forTasks("sam", "morning"), "a task that is gone": forTasks("sam", "")} {
		if allowed, err := d.Allows(draft); err != nil || !allowed {
			t.Error(name, allowed, err)
		}
		if r, err := d.Create(draft); err != nil || r.State != Allowed || r.AnsweredBy != ByStanding {
			t.Errorf("%s: %+v %v", name, r, err)
		}
		<-d.reports
	}
	careful, shared, other := forTasks("robin", "morning"), forTasks("robin"), forTasks("robin")
	careful.AskFirst, shared.Shared, other.Connection = true, &Shared{Channel: "group", Person: "Sam"}, "other mail"
	for name, draft := range map[string]Draft{"a task that wants to ask": careful, "asked in a shared chat": shared, "another account": other, "a payment": forTasks("pay")} {
		if allowed, err := d.Allows(draft); err != nil || allowed {
			t.Error(name, allowed, err)
		}
		if r, err := d.Create(draft); err != nil || r.State != Waiting {
			t.Errorf("%s: %+v %v", name, r, err)
		}
	}
	if err := d.EndStanding(list[0].ID); err != nil {
		t.Fatal(err)
	}
	if allowed, err := d.Allows(forTasks("robin")); err != nil || allowed {
		t.Fatal("after its end", allowed, err)
	}
}
