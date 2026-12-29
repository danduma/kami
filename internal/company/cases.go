package company

import (
	"cmp"
	"context"
	"encoding/json"
	"strings"
	"time"

	"kami/internal/shared"
)

// Case is what the commands read of a question or complaint. It is an ordinary record otherwise.
type Case struct {
	Title        string           `json:"title"`
	State        string           `json:"state"`
	Party        string           `json:"party"`
	Sender       string           `json:"sender"`
	Account      string           `json:"account"`
	Conversation string           `json:"conversation"`
	MessageID    string           `json:"messageId"`
	Draft        string           `json:"draft"`
	Messages     []map[string]any `json:"messages"`
}

func supportCase(ctx context.Context, tx *shared.Tx, id string) (Case, error) {
	c := Case{}
	r, err := tx.Get(ctx, "cases", id)
	if err != nil {
		return c, shared.Refuse("there is no case %q", id)
	}
	return c, r.Read(&c)
}

type caseLetter struct {
	ID         string `json:"id"`
	To         string `json:"to"`
	Subject    string `json:"subject"`
	Text       string `json:"text"`
	Solve      bool   `json:"solve"`
	Connection string `json:"connection"`
}

func (s *Service) sendCase(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in caseLetter
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	if s.Send == nil {
		return nil, shared.Refuse("nothing can be sent here")
	}
	var l Letter
	if err := d.Update(ctx, shared.Author{Kind: "kami"}, func(tx *shared.Tx) error {
		c, err := supportCase(ctx, tx, in.ID)
		if err != nil {
			return err
		}
		l = Letter{To: in.To, Text: strings.TrimSpace(cmp.Or(in.Text, c.Draft)), Files: []shared.File{}, Connection: cmp.Or(in.Connection, c.Account), Subject: in.Subject, About: LetterAbout{Case: in.ID, Solve: in.Solve}}
		l.Saved = l.To == ""
		if l.To == "" && strings.Contains(c.Sender, "@") {
			l.To = c.Sender
		}
		if l.To == "" && c.Party != "" {
			who, err := party(ctx, tx, c.Party)
			if err != nil {
				return err
			}
			if len(who.Email) > 0 {
				l.To = who.Email[0]
			}
		}
		if l.Subject == "" {
			l.Subject = c.Title
			if len(c.Messages) > 0 && !strings.HasPrefix(strings.ToLower(l.Subject), "re:") {
				l.Subject = "Re: " + l.Subject
			}
		}
		if c.Account != "" && l.Connection == c.Account {
			l.Thread, l.ReplyTo = c.Conversation, c.MessageID
		}
		switch {
		case l.Text == "":
			return shared.Refuse("there is no answer yet. Write it in text, or as the draft of the case")
		case l.To == "":
			return shared.Refuse("there is no mail address. Save one with the customer, or give it in to")
		}
		if in.Text != "" && in.Text != c.Draft { // What was typed is kept, also when the mail is never sent.
			_, err = tx.Put(ctx, "cases", in.ID, map[string]any{"draft": in.Text})
		}
		return err
	}); err != nil {
		return nil, err
	}
	said, err := s.Send(ctx, d, author, l)
	if err != nil {
		return nil, err
	}
	return map[string]any{"pending": true, "text": said}, nil
}

// answered adds an answer that went out to its case.
func (s *Service) answered(ctx context.Context, tx *shared.Tx, about LetterAbout, text string) error {
	c, err := supportCase(ctx, tx, about.Case)
	if err != nil {
		return err
	}
	b, err := business(ctx, tx)
	if err != nil {
		return err
	}
	now := s.now().UTC().Format(time.RFC3339)
	message := map[string]any{"at": now, "from": "us", "text": cmp.Or(strings.TrimSpace(text), c.Draft)}
	if by := cmp.Or(b.Person, b.Name); by != "" {
		message["by"] = by
	}
	set := map[string]any{"messages": append(c.Messages, message), "answeredAt": now, "state": "waiting", "draft": nil}
	if about.Solve {
		set["state"], set["solvedAt"] = "solved", now
	}
	_, err = tx.Put(ctx, "cases", about.Case, set)
	return err
}
