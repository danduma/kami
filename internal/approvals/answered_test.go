package approvals

import (
	"math"
	"testing"
)

func TestAnsweredListsWhatIsOverAndNothingElse(t *testing.T) {
	d := newDesk(t, nil)
	allowed := d.ask(mail("one", "Hello"))
	d.allow(allowed)
	d.reported(Done)
	refused := d.ask(mail("one", "Secret offer"))
	if _, err := d.Answer(refused.ID, refused.Hash, false); err != nil {
		t.Fatal(err)
	}
	d.reported(Refused)
	d.ask(mail("two", "Still waits"))
	gone := d.ask(mail("three", "Taken back"))
	if err := d.Withdraw(Origin{Chat: gone.Chat}, "The chat was deleted."); err != nil {
		t.Fatal(err)
	}
	var ids []string
	before, id := int64(math.MaxInt64), ""
	for {
		page, err := d.Answered(before, id, 1)
		if err != nil {
			t.Fatal(err)
		}
		if len(page) == 0 {
			break
		}
		ids = append(ids, page[0].ID)
		before, id = page[0].Over(), page[0].ID
	}
	if len(ids) != 2 || !(ids[0] == refused.ID && ids[1] == allowed.ID || ids[0] == allowed.ID && ids[1] == refused.ID) {
		t.Fatal(ids)
	}
}
