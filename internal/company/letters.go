package company

import (
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"kami/internal/company/invoice"
	"kami/internal/shared"
)

//go:embed letters.json
var lettersFile []byte

type letterWords struct {
	Hello   string    `json:"hello"`
	Bye     string    `json:"bye"`
	Due     string    `json:"due"`
	Invoice [2]string `json:"invoice"`
	Credit  [2]string `json:"credit"`
	Quote   [2]string `json:"quote"`
	Order   [2]string `json:"order"`
	Remind1 [2]string `json:"remind1"`
	Remind2 [2]string `json:"remind2"`
	Remind3 [2]string `json:"remind3"`
}

var letterTexts = sync.OnceValues(func() (map[string]letterWords, error) {
	var all map[string]letterWords
	err := json.Unmarshal(lettersFile, &all)
	return all, err
})

// Letter is a mail with a paper, before the owner has seen it.
type Letter struct {
	To         string        `json:"to"`
	Subject    string        `json:"subject"`
	Text       string        `json:"text"`
	Files      []shared.File `json:"files"`
	Connection string        `json:"connection,omitempty"`
	Thread     string        `json:"thread,omitempty"`
	ReplyTo    string        `json:"replyTo,omitempty"`
	About      LetterAbout   `json:"about"`
	// Repeats: Kami chose all of it, and the last reminder is a week ago. Then a reminder may go
	// out by itself, if the owner allowed that.
	Repeats bool `json:"-"`
	// Saved says that it goes to the address that is kept with the customer or the case.
	Saved bool `json:"-"`
}

// LetterAbout is what is noted once the mail went out.
type LetterAbout struct {
	Paper    string `json:"paper,omitempty"`
	Case     string `json:"case,omitempty"`
	Reminder bool   `json:"reminder,omitempty"`
	// Level of the reminder, so that two of the same never go out.
	Level int  `json:"level,omitempty"`
	Solve bool `json:"solve,omitempty"`
}

// remindAgain is how many days a customer has after a reminder.
const remindAgain = 7

type letterInput struct {
	ID         string `json:"id"`
	Reminder   bool   `json:"reminder"`
	To         string `json:"to"`
	Subject    string `json:"subject"`
	Text       string `json:"text"`
	Connection string `json:"connection"`
}

func (s *Service) letterCommands() []shared.Command {
	return []shared.Command{
		command("paper.letter", "The mail that Kami would send with a paper, in the customer's language, to read and change before paper.send. reminder writes one for an invoice that is late, firmer each time.", `{"id":"id","reminder":false}`, true, s.letter),
		{Name: "paper.send", About: "Puts the mail with the PDF and the e-invoice before the owner, who sends it with a button. Kami attaches the fixed files itself, and notes when it went out. What is left out is as in paper.letter. For a late invoice use reminder.",
			Input: `{"id":"id","reminder":false,"to":"","subject":"","text":"","connection":"only with several mail accounts"}`, Work: s.sendPaper},
		{Name: "case.send", About: "Puts the answer to a customer before the owner as a mail, who sends it with a button. Without text it is the draft of the case. When it went out, Kami adds it to the messages and the case waits for them, or it is solved with solve. For a case that came by another way than mail, answer there and add the message to the case.",
			Input: `{"id":"id","to":"","subject":"","text":"","solve":false,"connection":"only with several mail accounts"}`, Work: s.sendCase},
	}
}

func (s *Service) letter(ctx context.Context, tx *shared.Tx, in letterInput) (any, error) {
	return s.write(ctx, tx, in)
}

func (s *Service) write(ctx context.Context, tx *shared.Tx, in letterInput) (Letter, error) {
	l := Letter{About: LetterAbout{Paper: in.ID, Reminder: in.Reminder}, Connection: in.Connection, Files: []shared.File{}}
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return l, err
	}
	if err := s.sendable(p, in.Reminder); err != nil {
		return l, err
	}
	if in.Reminder {
		l.About.Level = len(p.Reminders) + 1
	}
	b, err := business(ctx, tx)
	if err != nil {
		return l, err
	}
	l.To = in.To
	if p.Party != "" {
		who, err := party(ctx, tx, p.Party)
		if err != nil {
			return l, err
		}
		if l.To == "" && len(who.Email) > 0 {
			l.To, l.Saved = who.Email[0], true
			l.Repeats = in.Reminder && in.Subject == "" && in.Text == "" && p.Due != "" && daysBetween(p.Due, s.today()) > 0 &&
				(len(p.Reminders) == 0 || daysBetween(p.Reminders[len(p.Reminders)-1].On, s.today()) >= remindAgain)
		}
	}
	all, err := letterTexts()
	if err != nil {
		return l, err
	}
	language := strings.ToLower(strings.ReplaceAll(cmp.Or(p.Language, b.Language), "_", "-"))
	words, there := all[language]
	if !there {
		language, _, _ = strings.Cut(language, "-")
		if words, there = all[language]; !there {
			language, words = "en", all["en"]
		}
	}
	text := map[string][2]string{"invoice": words.Invoice, "credit": words.Credit, "quote": words.Quote, "order": words.Order}[p.Kind]
	if in.Reminder {
		text = [][2]string{words.Remind1, words.Remind2, words.Remind3}[min(len(p.Reminders), 2)]
	}
	due := invoice.Day(p.Due, language)
	pay := ""
	if p.Kind == "invoice" && p.Due != "" && p.cents(p.Open) > 0 {
		pay = strings.ReplaceAll(words.Due, "{due}", due)
	}
	fill := strings.NewReplacer("{number}", p.Number, "{amount}", invoice.Money(p.cents(p.Gross), p.Currency, language), "{open}", invoice.Money(p.cents(p.Open), p.Currency, language), "{due}", due, "{pay}", pay)
	l.Subject = cmp.Or(in.Subject, fill.Replace(text[0])+" · "+cmp.Or(b.Name, b.LegalName))
	hello := words.Hello
	body := strings.TrimSpace(fill.Replace(text[1]))
	if strings.HasSuffix(hello, ".") || strings.HasSuffix(hello, ":") || language == "en" {
		body = upper(body)
	}
	l.Text = cmp.Or(in.Text, hello+"\n\n"+body+"\n\n"+words.Bye+"\n"+strings.Join(filled(b.Person, cmp.Or(b.LegalName, b.Name), b.Phone), "\n"))
	for _, file := range []*shared.File{p.File, p.EInvoice} {
		if file != nil {
			l.Files = append(l.Files, *file)
		}
	}
	return l, nil
}

func upper(text string) string {
	runes := []rune(text)
	if len(runes) > 0 {
		runes[0] = []rune(strings.ToUpper(string(runes[0])))[0]
	}
	return string(runes)
}

func filled(texts ...string) []string {
	var all []string
	for _, text := range texts {
		if text != "" {
			all = append(all, text)
		}
	}
	return all
}

func (s *Service) sendable(p Paper, reminder bool) error {
	switch {
	case !ours(p.Kind):
		return shared.Refuse("this came in and is not sent")
	case p.From.outside():
		return p.own()
	case p.Issued == "":
		return shared.Refuse("issue it first, with paper.issue")
	case reminder && (p.Kind != "invoice" || p.State != "open" && p.State != "part"):
		return shared.Refuse("%s is not open any more", p.Number)
	case p.State == "cancelled" && p.Kind == "invoice":
		return shared.Refuse("%s was cancelled", p.Number)
	}
	return nil
}

func (s *Service) sendPaper(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in letterInput
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	if s.Send == nil {
		return nil, shared.Refuse("nothing can be sent here")
	}
	if err := d.Update(ctx, shared.Author{Kind: "kami"}, func(tx *shared.Tx) error {
		_, err := s.write(ctx, tx, in)
		return err
	}); err != nil {
		return nil, err
	}
	made, err := s.Files(ctx, d, in.ID)
	if err != nil {
		return nil, err
	}
	var l Letter
	if err := d.Update(ctx, shared.Author{Kind: "kami"}, func(tx *shared.Tx) error {
		l, err = s.write(ctx, tx, in)
		return err
	}); err != nil {
		return nil, err
	}
	if l.To == "" {
		return nil, shared.Refuse("the customer has no mail address yet. Save one, or give it in to")
	}
	said, err := s.Send(ctx, d, author, l)
	if err != nil {
		return nil, err
	}
	return map[string]any{"pending": true, "text": said, "missingForEInvoice": made.Missing}, nil
}

// Ready says why a letter should not go out any more: it may have waited for days.
func (s *Service) Ready(ctx context.Context, raw json.RawMessage) error {
	return s.about(ctx, raw, func(tx *shared.Tx, about LetterAbout) error {
		if about.Case != "" {
			_, err := supportCase(ctx, tx, about.Case)
			return err
		}
		p, err := paper(ctx, tx, about.Paper)
		if err != nil {
			return err
		}
		if n := len(p.Reminders); about.Level > 0 && n >= about.Level {
			return shared.Refuse("another reminder of %s went out on %s", p.Number, p.Reminders[n-1].On)
		}
		return s.sendable(p, about.Reminder)
	})
}

// Sent notes that a letter went out: on the paper and in the history of the customer, or in the case.
func (s *Service) Sent(ctx context.Context, raw json.RawMessage, to, text string) error {
	return s.about(ctx, raw, func(tx *shared.Tx, about LetterAbout) error {
		if about.Case != "" {
			return s.answered(ctx, tx, about, text)
		}
		p, err := paper(ctx, tx, about.Paper)
		if err != nil {
			return err
		}
		title := invoice.Word(p.Kind, "en") + " " + p.Number
		if about.Reminder {
			title = "Reminder: " + title
			_, err = s.remindPaper(ctx, tx, struct{ ID, To string }{p.ID, to})
		} else {
			_, err = s.sentPaper(ctx, tx, struct{ ID, To string }{p.ID, to})
		}
		if err != nil || p.Party == "" {
			return err
		}
		_, err = tx.Put(ctx, "touches", "", map[string]any{"kind": "mail", "direction": "out", "at": s.now().UTC().Format(time.RFC3339), "party": p.Party, "paper": p.ID, "title": title})
		return err
	})
}

func (s *Service) about(ctx context.Context, raw json.RawMessage, do func(*shared.Tx, LetterAbout) error) error {
	var about LetterAbout
	if err := json.Unmarshal(raw, &about); err != nil {
		return err
	}
	d, err := s.Open(ctx)
	if err != nil {
		return err
	}
	return d.Update(ctx, shared.Author{Kind: "kami"}, func(tx *shared.Tx) error { return do(tx, about) })
}
