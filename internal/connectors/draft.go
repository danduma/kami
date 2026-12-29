package connectors

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/mail"
	"net/url"
	"path"
	"slices"
	"strings"

	"kami/internal/approvals"
	"kami/internal/cards"
)

// heldDraft is a held call that sends a message: what the owner sees of it, and how
// their text gets into its body.
type heldDraft struct {
	held  heldRequest
	draft cards.Draft
	write func(cards.DraftText) (body any, err error)
}

// draftForms are the calls that send a message. Each reports false for a call with
// something that a draft card would not show. Such a call keeps the ordinary card with
// the exact request.
var draftForms = []struct {
	host, path string
	read       func(d *heldDraft, body json.RawMessage) bool
}{
	{"gmail.googleapis.com", "/gmail/v1/users/*/messages/send", readGmailSend},
	{"graph.microsoft.com", "/v1.0/me/sendMail", readOutlookSend},
	{"graph.microsoft.com", "/v1.0/me/messages/*/reply", readOutlookReply},
	{"slack.com", "/api/chat.postMessage", readSlackPost},
}

func readDraft(r approvals.Request) (heldDraft, bool) {
	var d heldDraft
	if r.Kind != requestKind || json.Unmarshal(r.Payload, &d.held) != nil {
		return d, false
	}
	in := d.held.Request
	address, err := url.Parse(in.URL)
	if err != nil || in.Method != "POST" || address.RawQuery != "" || len(in.Query) > 0 {
		return d, false
	}
	for _, form := range draftForms {
		if ok, _ := path.Match(form.path, address.Path); ok && address.Host == form.host {
			d.draft.Account = d.held.Account
			if !form.read(&d, in.Body) {
				return d, false
			}
			d.draft.ID, d.draft.Hash = r.ID, r.Hash
			return d, true
		}
	}
	return d, false
}

func readGmailSend(d *heldDraft, data json.RawMessage) bool {
	var body struct {
		Raw string `json:"raw"`
		// The thread is where the mail is filed. It changes nothing for who gets it.
		Thread string `json:"threadId,omitempty"`
	}
	if strict(data, &body) != nil {
		return false
	}
	raw, err := decodeMail(body.Raw)
	if err != nil {
		return false
	}
	draft, ok := cards.ReadMail(raw)
	if draft.Account == "" {
		draft.Account = d.draft.Account
	}
	d.draft = draft
	d.write = func(text cards.DraftText) (any, error) {
		edited, err := cards.EditMail(raw, text)
		body.Raw = base64.URLEncoding.EncodeToString(edited)
		return body, err
	}
	return ok
}

type graphRecipient struct {
	Address struct {
		Address string `json:"address"`
		Name    string `json:"name,omitempty"`
	} `json:"emailAddress"`
}

type graphBody struct {
	Type    string `json:"contentType,omitempty"`
	Content string `json:"content"`
}

type graphMail struct {
	Subject     string            `json:"subject,omitempty"`
	Body        *graphBody        `json:"body,omitempty"`
	To          []graphRecipient  `json:"toRecipients,omitempty"`
	Cc          []graphRecipient  `json:"ccRecipients,omitempty"`
	Bcc         []graphRecipient  `json:"bccRecipients,omitempty"`
	Attachments []json.RawMessage `json:"attachments,omitempty"`
}

func graphRead(list []graphRecipient) string {
	out := make([]*mail.Address, len(list))
	for i, r := range list {
		out[i] = &mail.Address{Name: r.Address.Name, Address: r.Address.Address}
	}
	return cards.Readable(out)
}

// show puts a mail into a draft. It reports false for a mail without a recipient or
// with a file that has no name.
func (m graphMail) show(d *cards.Draft) bool {
	d.To, d.Cc, d.Bcc, d.Subject = graphRead(m.To), graphRead(m.Cc), graphRead(m.Bcc), m.Subject
	for _, data := range m.Attachments {
		var file struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(data, &file) != nil || file.Name == "" {
			return false
		}
		d.Attachments = append(d.Attachments, file.Name)
	}
	return len(m.To) > 0
}

func (m *graphMail) edit(text cards.DraftText) error {
	m.Subject = strings.Join(strings.Fields(text.Subject), " ")
	for _, field := range []struct {
		name, value string
		into        *[]graphRecipient
	}{{"To", text.To, &m.To}, {"Cc", text.Cc, &m.Cc}, {"Bcc", text.Bcc, &m.Bcc}} {
		*field.into = nil
		if strings.TrimSpace(field.value) == "" && field.name != "To" {
			continue
		}
		list, err := cards.Recipients(field.name, field.value)
		if err != nil {
			return err
		}
		for _, address := range list {
			var r graphRecipient
			r.Address.Address, r.Address.Name = address.Address, address.Name
			*field.into = append(*field.into, r)
		}
	}
	return nil
}

func readOutlookSend(d *heldDraft, data json.RawMessage) bool {
	var body struct {
		Message graphMail `json:"message"`
		Save    *bool     `json:"saveToSentItems,omitempty"`
	}
	if strict(data, &body) != nil || body.Message.Body == nil || !strings.EqualFold(body.Message.Body.Type, "text") || !body.Message.show(&d.draft) {
		return false
	}
	d.draft.Body = body.Message.Body.Content
	d.write = func(text cards.DraftText) (any, error) {
		body.Message.Body.Content = text.Body
		return body, body.Message.edit(text)
	}
	return true
}

// readOutlookReply reads an answer that names its recipients. Without them only
// Outlook knows who gets it, so it stays an ordinary request.
func readOutlookReply(d *heldDraft, data json.RawMessage) bool {
	var body struct {
		Message graphMail `json:"message"`
		Comment string    `json:"comment"`
	}
	if strict(data, &body) != nil || body.Message.Body != nil || !body.Message.show(&d.draft) {
		return false
	}
	d.draft.Body = body.Comment
	d.write = func(text cards.DraftText) (any, error) {
		body.Comment = text.Body
		return body, body.Message.edit(text)
	}
	return true
}

func readSlackPost(d *heldDraft, data json.RawMessage) bool {
	var body struct {
		Channel string `json:"channel"`
		Text    string `json:"text"`
		Thread  string `json:"thread_ts,omitempty"`
	}
	if strict(data, &body) != nil || body.Channel == "" || body.Text == "" {
		return false
	}
	d.draft.To, d.draft.Body, d.draft.Fixed = body.Channel, body.Text, []string{"to"}
	d.write = func(text cards.DraftText) (any, error) {
		body.Text = text.Body
		return body, nil
	}
	return true
}

// WaitingDraft returns the message that a request sends when it is allowed, if a
// draft card can show all of it. r needs its Payload.
func WaitingDraft(r approvals.Request) (cards.Draft, bool) {
	if held, fields, ok := readActionDraft(r); ok {
		text, _ := fields[held.Message.Text].(string)
		return cards.Draft{ID: r.ID, Hash: r.Hash, Account: held.Account, DraftText: cards.DraftText{To: held.To, Body: text}, Fixed: []string{"to"}, Reason: r.Reason}, true
	}
	d, ok := readDraft(r)
	if !ok {
		return cards.Draft{}, false
	}
	if len(d.draft.Fixed) > 0 {
		d.draft.Reason = r.Reason
	}
	return d.draft, true
}

// editHeld writes the text that the owner sends into a held message.
func editHeld(r approvals.Request, text cards.DraftText) (approvals.Card, error) {
	d, ok := readDraft(r)
	if !ok || strings.TrimSpace(text.Body) == "" && d.draft.Fixed != nil {
		return approvals.Card{}, fmt.Errorf("%w: this change is not a draft", approvals.ErrInvalid)
	}
	body, err := d.write(text)
	if err != nil {
		return approvals.Card{}, err
	}
	if d.held.Request.Body, err = json.Marshal(body); err != nil {
		return approvals.Card{}, err
	}
	card := r.Card
	card.Detail = requestDetail(apiArgs{}, d.held.Request)
	card.Payload, err = json.Marshal(d.held)
	return card, err
}

// lasting tells what the owner can allow for good: everywhere, to add and change events that
// concern nobody else, and for every run of a scheduled task, messages to the
// same people from the same account, and actions whose plugin says so. Other calls are asked
// for each time, because nobody can tell from them what they pay for or delete. In an account
// that is only read, only the first can be allowed: the card says all of what it is about.
func (s *Service) lasting(r approvals.Request) (approvals.Lasting, bool) {
	var request heldRequest
	if r.Kind == requestKind && json.Unmarshal(r.Payload, &request) == nil && request.Event != nil {
		return lastingEvents(r.Connection, request)
	}
	if c, err := s.store.connection(r.Connection); err == nil && c.Access == ReadOnly {
		return approvals.Lasting{}, false
	}
	if held, fields, ok := readActionDraft(r); ok {
		address, _ := fields[held.Message.To].(string) // held.To has the name that belongs to it.
		return approvals.Lasting{What: approvals.Same(r.Kind, r.Connection, held.Account, held.Action, address), Name: held.To, Message: true}, address != ""
	}
	if d, ok := readDraft(r); ok {
		people, names := []string{}, []string{}
		for _, list := range []string{d.draft.To, d.draft.Cc, d.draft.Bcc} {
			if strings.TrimSpace(list) == "" {
				continue
			}
			names = append(names, list)
			if len(d.draft.Fixed) > 0 { // The channel of a post is no address.
				people = append(people, list)
				continue
			}
			found, err := cards.Recipients("To", list)
			if err != nil {
				return approvals.Lasting{}, false
			}
			for _, address := range found {
				people = append(people, strings.ToLower(address.Address))
			}
		}
		slices.Sort(people)
		if d.held.Repeats != "" {
			return approvals.Lasting{What: approvals.Same("letters", r.Connection, d.held.Account, d.held.Repeats), Name: d.held.Repeats, Message: true}, true
		}
		// The owner has not seen the files of the next message, so one with files is asked for. A
		// Letter has only files that the Host made and attached itself, and is allowed apart.
		what := "message"
		if d.held.About != nil {
			what = "letter"
		}
		return approvals.Lasting{What: approvals.Same(what, r.Connection, d.draft.Account, slices.Compact(people)), Name: strings.Join(names, ", "), Message: true},
			len(people) > 0 && (len(d.draft.Attachments) == 0 || d.held.About != nil)
	}
	var held heldAction
	if r.Kind != actionKind || json.Unmarshal(r.Payload, &held) != nil || held.Repeats == "" {
		return approvals.Lasting{}, false
	}
	return approvals.Lasting{What: approvals.Same(r.Kind, r.Connection, held.Account, held.Action), Name: held.Repeats}, true
}
