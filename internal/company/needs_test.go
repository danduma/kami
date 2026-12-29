package company

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"kami/internal/shared"
)

func needsOf(t *testing.T, d *shared.Database) string {
	t.Helper()
	var said []string
	for _, n := range run(t, d, "needs", `{}`)["needs"].([]any) {
		one := n.(map[string]any)
		said = append(said, fmt.Sprintf("%v %v %v", one["what"], one["count"], one["first"]))
	}
	return strings.Join(said, ", ")
}

func TestWhatWaitsForTheOwner(t *testing.T) {
	s, d := shop(t, "2027-01-04")
	bill := run(t, d, "paper.receive", `{"kind":"bill","partyName":"Paper Mill","number":"9","issued":"2026-12-20","due":"2027-01-08","gross":50000}`)["id"].(string)
	id := draft(t, d, "korn", 1000)
	issue(t, d, id, "2026-12-15") // Due on 29 December.
	save(t, d, "cases", "cup", `{"title":"Broken cup","state":"new","receivedAt":"2027-01-04T08:00:00Z","due":"2027-01-06T08:00:00Z"}`)
	save(t, d, "cases", "old", `{"title":"Late","state":"solved","due":"2027-01-02T08:00:00Z"}`)
	save(t, d, "cases", "asked", `{"title":"Which size","state":"waiting","due":"2027-01-02T08:00:00Z"}`)
	if got := needsOf(t, d); got != "" {
		t.Fatal("nothing is set up:", got)
	}
	run(t, d, "area.set", `{"id":"invoices"}`)
	run(t, d, "area.set", `{"id":"support"}`)
	run(t, d, "area.set", `{"id":"money"}`)
	if got := needsOf(t, d); got != "late 1 2026-12-29" {
		t.Fatal(got)
	}
	on(s, "2027-01-05")
	if got := needsOf(t, d); got != "cases 1 2027-01-06, bills 1 2027-01-08, late 1 2026-12-29" {
		t.Fatal(got)
	}
	run(t, d, "paper.remind", fmt.Sprintf(`{"id":%q}`, id))
	run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q}`, bill))
	run(t, d, "area.set", `{"id":"support","home":"outside","connection":"c1","connectionName":"Desk"}`)
	if got := needsOf(t, d); got != "" {
		t.Fatal(got)
	}
	// A line that nobody can place, and a balance under the limit of 1,000.
	bring(t, d, "bank", `{"on":"2027-01-05","amount":90000}`, line("2027-01-05", -1234, "Unknown Ltd", "7781"))
	if got := needsOf(t, d); got != "lines 1 2027-01-05, cash 1 2027-01-05" {
		t.Fatal(got)
	}
	on(s, "2027-01-12")
	if got := needsOf(t, d); !strings.HasPrefix(got, "late 1 2026-12-29") {
		t.Fatal("a week after the reminder:", got)
	}
}

// A reminder may go out by itself only when Kami chose all of it, and a week after the last one.
func TestWhichRemindersMayGoOutByThemselves(t *testing.T) {
	s, d := shop(t, "2026-12-15")
	s.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	var last Letter
	s.Send = func(_ context.Context, _ *shared.Database, _ shared.Author, l Letter) (string, error) {
		last = l
		return "waits", nil
	}
	id := draft(t, d, "korn", 1000)
	issue(t, d, id, "") // Due on 29 December.
	may := func(day, more string) bool {
		t.Helper()
		on(s, day)
		run(t, d, "paper.send", fmt.Sprintf(`{"id":%q%s}`, id, more))
		return last.Repeats
	}
	for _, not := range [][2]string{{"2027-01-05", ``}, {"2026-12-29", `,"reminder":true`}, {"2027-01-05", `,"reminder":true,"to":"someone@else.test"`}, {"2027-01-05", `,"reminder":true,"text":"Pay!"`}, {"2027-01-05", `,"reminder":true,"subject":"Pay!"`}} {
		if may(not[0], not[1]) {
			t.Error("asks the owner:", not)
		}
	}
	if !may("2027-01-05", `,"reminder":true`) || last.About.Level != 1 {
		t.Fatalf("%+v", last)
	}
	first, _ := json.Marshal(last.About)
	if err := s.Sent(t.Context(), first, last.To, last.Text); err != nil {
		t.Fatal(err)
	}
	if err := s.Ready(t.Context(), first); err == nil || !strings.Contains(err.Error(), "another reminder") {
		t.Fatal("the same reminder twice:", err)
	}
	if may("2027-01-08", `,"reminder":true`) || !may("2027-01-12", `,"reminder":true`) || last.About.Level != 2 {
		t.Fatalf("%+v", last)
	}
}

// A quarter of the print shop. The scheduled tasks do each day what their instructions say, and
// an owner who is often late presses the buttons.
func TestAQuarterOfThePrintShop(t *testing.T) {
	s, d := shop(t, "2027-01-01")
	s.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	for _, area := range []string{"invoices", "money", "support"} {
		run(t, d, "area.set", fmt.Sprintf(`{"id":%q}`, area))
	}
	type card struct {
		about    string
		to, text string
		answer   int // the day on which the owner presses
	}
	dice, day := rand.New(rand.NewPCG(7, 11)), 0
	var cards []card
	s.Send = func(_ context.Context, _ *shared.Database, _ shared.Author, l Letter) (string, error) {
		about, _ := json.Marshal(l.About)
		if !slices.ContainsFunc(cards, func(c card) bool { return c.about == string(about) }) {
			cards = append(cards, card{string(about), l.To, l.Text, day + dice.IntN(7)})
		}
		return "waits", nil
	}
	pays, reminded, answered, shown := map[int][]string{}, map[string][]int{}, map[string]int{}, map[string]int{}
	paid, late, quiet, stopped := map[string]int{}, 0, 0, 0
	bring(t, d, "bank", `{"on":"2027-01-01","amount":500000}`)
	for ; day < 90; day++ {
		now := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, day)
		date := now.Format(time.DateOnly)
		on(s, date)
		if now.Weekday() == time.Saturday || now.Weekday() == time.Sunday {
			continue
		}
		busy := false
		if day%4 == 0 && day < 60 { // An invoice, that is paid early, late or never.
			id := draft(t, d, "korn", 1000+100*day)
			number := issue(t, d, id, "")
			if delay := []int{9, 16, 20, 26, 41, 999}[dice.IntN(6)]; delay < 999 {
				at := day + delay
				for w := now.AddDate(0, 0, delay).Weekday(); w == time.Saturday || w == time.Sunday; w = now.AddDate(0, 0, at-day).Weekday() {
					at++
				}
				gross := 0
				for _, o := range run(t, d, "report", `{"name":"open"}`)["fromCustomers"].([]any) {
					if one := o.(map[string]any); one["id"] == id {
						gross = int(one["open"].(map[string]any)["amount"].(float64))
					}
				}
				pays[at] = append(pays[at], line(now.AddDate(0, 0, at-day).Format(time.DateOnly), gross, "Bäckerei Korn GmbH", number))
			}
		}
		if day%11 == 3 { // Somebody complains, and wants an answer in three days.
			busy = true
			save(t, d, "cases", fmt.Sprint("case", day), fmt.Sprintf(`{"title":"Smudged print","kind":"complaint","state":"new","sender":"office@korn.test","receivedAt":"%sT08:00:00Z","due":"%sT08:00:00Z","draft":"We print it again.","messages":[{"at":"%sT08:00:00Z","from":"them","text":"It is smudged."}]}`, date, now.AddDate(0, 0, 3).Format(time.DateOnly), date))
			run(t, d, "case.send", fmt.Sprintf(`{"id":"case%d"}`, day))
		}
		// The statement comes twice, as banks do. What is certain is matched as it comes in.
		if lines := pays[day]; len(lines) > 0 {
			for range 2 {
				bring(t, d, "bank", "", lines...)
			}
		}
		// Late invoices, each morning.
		for _, o := range run(t, d, "report", `{"name":"open"}`)["fromCustomers"].([]any) {
			one := o.(map[string]any)
			since := 99
			if on, _ := one["remindedOn"].(string); on != "" {
				since = daysBetween(on, date)
			}
			if one["late"].(float64) > 3 && since >= 7 {
				busy = true
				run(t, d, "paper.send", fmt.Sprintf(`{"id":%q,"reminder":true}`, one["id"]))
			}
		}
		for _, n := range run(t, d, "needs", `{}`)["needs"].([]any) {
			busy = true
			if one := n.(map[string]any); one["what"] == "cases" {
				for _, id := range one["ids"].([]any) {
					if _, before := shown[id.(string)]; !before {
						shown[id.(string)] = day
					}
				}
			}
		}
		// The owner answers what is due for it. What is no longer right must not go out.
		cards = slices.DeleteFunc(cards, func(c card) bool {
			if c.answer > day {
				return false
			}
			var about LetterAbout
			_ = json.Unmarshal([]byte(c.about), &about)
			if err := s.Ready(t.Context(), json.RawMessage(c.about)); err != nil {
				stopped++
				return true
			}
			if about.Reminder {
				if state := rows(t, d, fmt.Sprintf("SELECT state FROM papers WHERE id='%s'", about.Paper)); state != "[[open]]" {
					t.Errorf("%s: a reminder for an invoice that is %s", date, state)
				}
				if before := reminded[about.Paper]; len(before) > 0 && day-before[len(before)-1] < 7 {
					t.Errorf("%s: two reminders in %d days", date, day-before[len(before)-1])
				}
				reminded[about.Paper] = append(reminded[about.Paper], day)
				late++
			} else {
				answered[about.Case] = day
			}
			if err := s.Sent(t.Context(), json.RawMessage(c.about), c.to, c.text); err != nil {
				t.Error(err)
			}
			return true
		})
		if !busy && len(cards) == 0 && needsOf(t, d) == "" {
			quiet++
		}
	}
	for _, r := range strings.Fields(strings.Trim(strings.ReplaceAll(rows(t, d, "SELECT p.number FROM papers p, json_each(p.payments) WHERE p.kind='invoice'"), "[", ""), "] ")) {
		paid[strings.Trim(r, "]")]++
	}
	for number, times := range paid {
		if times > 1 {
			t.Errorf("%s was paid %d times", number, times)
		}
	}
	for at := 3; at < 85; at += 11 {
		id := fmt.Sprint("case", at)
		when, done := answered[id]
		seen, was := shown[id]
		if weekend := time.Date(2027, 1, 1+at, 0, 0, 0, 0, time.UTC).Weekday(); weekend == time.Saturday || weekend == time.Sunday {
			continue
		}
		if !(done && when <= at+3) && !(was && seen <= at+3) {
			t.Errorf("%s was neither answered nor shown in time", id)
		}
	}
	if len(paid) < 5 || late < 5 || quiet < 10 || stopped < 1 {
		t.Fatalf("a quarter in which too little happened: %d paid, %d reminders, %d quiet days, %d stopped", len(paid), late, quiet, stopped)
	}
}

// Old records of a program that cannot be read look as if nothing happened there.
func TestAProgramThatCannotBeReadIsSaid(t *testing.T) {
	s, d := shop(t, "2027-01-04")
	give := func(problem string) {
		t.Helper()
		s.Read = func(context.Context, string, string, int64, int) ([]Outside, error) { return nil, nil }
		if _, err := s.Mirror(t.Context(), Program{Connection: "crm", Name: "HubSpot", Problem: problem}); err != nil {
			t.Fatal(err)
		}
	}
	give("HubSpot does not accept this sign-in")
	if got := needsOf(t, d); got != "" {
		t.Fatal("nobody uses it:", got)
	}
	run(t, d, "area.set", `{"id":"customers","home":"outside","connection":"crm","connectionName":"HubSpot"}`)
	give("HubSpot does not accept this sign-in")
	if got := needsOf(t, d); got != "programs 1 <nil>" {
		t.Fatal(got)
	}
	give("")
	if got := needsOf(t, d); got != "" {
		t.Fatal(got)
	}
}
