package company

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"kami/internal/shared"
)

func TestALetterWithAnInvoice(t *testing.T) {
	s, d := shop(t, "2026-12-30")
	id := draft(t, d, "korn", 1000)
	refused(t, d, "paper.letter", fmt.Sprintf(`{"id":%q}`, id), "issue it first")
	issue(t, d, id, "")
	letter := run(t, d, "paper.letter", fmt.Sprintf(`{"id":%q}`, id))
	if letter["to"] != "office@korn.test" || letter["subject"] != "Rechnung 2026-0007 · Tinta Print" || !strings.Contains(letter["text"].(string), "Guten Tag,\n\nanbei erhalten Sie die Rechnung 2026-0007 über 23,80 €. Bitte überweisen Sie den Betrag bis zum 13.01.2027.\n\nFreundliche Grüße\nAnn Berg\nTinta Print") {
		t.Fatal(letter)
	}
	var sent []Letter
	s.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF"), nil }
	s.Send = func(_ context.Context, _ *shared.Database, _ shared.Author, l Letter) (string, error) {
		sent = append(sent, l)
		return "waits", nil
	}
	if made := run(t, d, "paper.send", fmt.Sprintf(`{"id":%q,"text":"Dear Korn"}`, id)); made["pending"] != true {
		t.Fatal(made)
	}
	if l := sent[0]; l.Text != "Dear Korn" || len(l.Files) != 2 || l.Files[0].Name != "2026-0007 Tinta Print.pdf" || l.Files[1].Mime != "application/xml" {
		t.Fatalf("%+v", l)
	}
	about, _ := json.Marshal(sent[0].About)
	if err := s.Ready(t.Context(), about); err != nil {
		t.Fatal(err)
	}
	if err := s.Sent(t.Context(), about, "office@korn.test", ""); err != nil {
		t.Fatal(err)
	}
	if got := rows(t, d, "SELECT p.sentTo,t.kind,t.title,t.direction FROM papers p JOIN touches t ON t.paper=p.id"); got != "[[office@korn.test mail Invoice 2026-0007 out]]" {
		t.Fatal(got)
	}
	// Reminders get firmer, and none goes out once it is paid.
	for n, want := range []string{"Zahlungserinnerung", "Zweite Mahnung", "Letzte Mahnung", "Letzte Mahnung"} {
		on(s, fmt.Sprintf("2027-02-%02d", n+1))
		if letter = run(t, d, "paper.letter", fmt.Sprintf(`{"id":%q,"reminder":true}`, id)); !strings.Contains(letter["subject"].(string), want) {
			t.Fatal(letter)
		}
		about, _ = json.Marshal(LetterAbout{Paper: id, Reminder: true})
		if err := s.Sent(t.Context(), about, "office@korn.test", ""); err != nil {
			t.Fatal(err)
		}
	}
	run(t, d, "paper.pay", fmt.Sprintf(`{"id":%q}`, id))
	if err := s.Ready(t.Context(), about); err == nil || !strings.Contains(err.Error(), "not open any more") {
		t.Fatal(err)
	}
	for language, w := range mustLetters(t) {
		for _, one := range [][2]string{w.Invoice, w.Credit, w.Quote, w.Order, w.Remind1, w.Remind2, w.Remind3} {
			if one[0] == "" || !strings.Contains(one[0]+one[1], "{number}") {
				t.Fatal(language, one)
			}
		}
	}
}

func mustLetters(t *testing.T) map[string]letterWords {
	t.Helper()
	all, err := letterTexts()
	if err != nil || len(all) != 11 {
		t.Fatal(len(all), err)
	}
	return all
}
