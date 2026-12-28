package connectors

import (
	"slices"
	"strings"
	"testing"

	"kami/internal/approvals"
)

func TestAChangeThatNobodyWasAskedAboutIsReported(t *testing.T) {
	d := newDesk(t)
	var made []string
	d.made = func(scope Scope, c Connection, title, detail string) {
		made = append(made, scope.Origin.Chat+" "+c.ID+": "+title+"\n"+detail)
	}
	d.restart(t)
	const label = `{"connection":"todoist","method":"POST","url":"https://api.todoist.com/api/v1/tasks/1","body":{"labels":["home"]},"reason":"Label the task"}`
	if _, err := d.call(t, mine("main"), label); err != nil {
		t.Fatal(err)
	}
	if len(made) != 1 || !strings.HasPrefix(made[0], "main todoist: Label the task\nPOST https://api.todoist.com/api/v1/tasks/1\n") || !strings.Contains(made[0], `"home"`) {
		t.Fatal(made)
	}
	// Reading is no change, and a request that waits is in the owner's list by itself.
	if _, err := d.call(t, mine("main"), `{"connection":"todoist","method":"GET","url":"https://api.todoist.com/api/v1/tasks"}`); err != nil {
		t.Fatal(err)
	}
	d.allow(t, d.ask(t, mine("main"), deleteTask))
	d.reported(t, approvals.Done)
	d.mu.Lock()
	d.status = 403
	d.mu.Unlock()
	if _, err := d.call(t, mine("main"), label); err != nil {
		t.Fatal(err)
	}
	if len(made) != 1 {
		t.Fatal(made)
	}
	// A change without a reason is called what it does.
	d.mu.Lock()
	d.status = 200
	d.mu.Unlock()
	if _, err := d.call(t, mine("main"), strings.Replace(label, `,"reason":"Label the task"`, "", 1)); err != nil || len(made) != 2 || !strings.Contains(made[1], ": POST api.todoist.com\n") {
		t.Fatal(made, err)
	}
}

func TestAnActionReportsWhatItSent(t *testing.T) {
	d := newDesk(t)
	var titles, details []string
	d.made = func(_ Scope, _ Connection, title, detail string) {
		titles, details = append(titles, title), append(details, detail)
	}
	d.restart(t)
	chatty(t, d, "one")
	ask := Ask
	if _, err := d.Add(t.Context(), Input{Service: "chatty", Values: map[string]string{"site": "http://192.168.1.20:8069", "token": "k"}, Access: &ask}); err != nil {
		t.Fatal(err)
	}
	for _, input := range []string{`{"connection":"chatty","action":"people","input":{}}`, `{"connection":"chatty","action":"mute","input":{}}`, `{"connection":"chatty","action":"send","input":{"chat":"7","text":"Hi"}}`} {
		if _, err := action(t, d, mine("main"), input); err != nil {
			t.Fatal(err)
		}
	}
	// Only the one that can be undone went ahead. Its detail comes from the real call.
	if !slices.Equal(titles, []string{"Mute a chat"}) || !strings.Contains(details[0], "To: Ana Ruiz") || !strings.Contains(details[0], "POST http://192.168.1.20:8069/send") {
		t.Fatal(titles, details)
	}
}
