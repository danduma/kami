package connectors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"slices"
	"strings"

	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

// Letter is a mail that Kami's own code writes, with files that it attaches itself, such as an
// invoice. The owner sees it as a draft like every other mail.
type Letter struct {
	Connection string // Empty is the only account that sends mail.
	To         string
	Subject    string
	Text       string
	Files      []LetterFile
	Reason     string
	// Thread is the conversation in Gmail that this answers, and ReplyTo the Message-ID of the mail in it.
	Thread  string
	ReplyTo string
	// About is what the mail belongs to. Letters gets it before and after sending. Two letters
	// about the same never wait at once.
	About json.RawMessage
	// Repeats names a sort of letter that the owner can allow for good as a whole, whoever gets
	// it, because Kami's own code chose its words, its files and its address. Clients know the word.
	Repeats string
}

// Reminders are the letters about late invoices.
const Reminders = "kami:reminders"

type LetterFile struct {
	Name string
	Mime string
	Data []byte
}

// Letters knows what a letter is about.
type Letters interface {
	// Ready says why a letter should not go out any more, such as an invoice paid meanwhile.
	Ready(ctx context.Context, about json.RawMessage) error
	// Sent gets the mail as it went out, with what the owner changed on the card.
	Sent(ctx context.Context, about json.RawMessage, to, text string) error
}

// ErrNoMail says that no connected account can send a mail.
var ErrNoMail = errors.New("no connected account can send mail. Google and Microsoft can, once they are connected")

// ErrManyMail says that the account has to be named.
var ErrManyMail = errors.New("say from which account in connection")

// UseLetters comes before the approvals start.
func (s *Service) UseLetters(letters Letters) { s.options.Letters = letters }

// mailer finds the account that sends.
func (s *Service) mailer(scope Scope, id string) (Connection, error) {
	all, err := s.List()
	if err != nil {
		return Connection{}, err
	}
	var can []Connection
	for _, c := range all {
		if c.Method != App || c.Service != "google" && c.Service != "microsoft" || len(c.Parts) > 0 && !slices.Contains(c.Parts, "mail") || !scope.All && !slices.Contains(scope.Connections, c.ID) {
			continue
		}
		if c.ID == id {
			return c, nil
		}
		can = append(can, c)
	}
	switch {
	case len(can) == 0:
		return Connection{}, ErrNoMail
	case id != "":
		return Connection{}, fmt.Errorf("%s cannot send mail", id)
	case len(can) > 1:
		var names []string
		for _, c := range can {
			names = append(names, c.ID+" ("+c.Account+")")
		}
		return Connection{}, fmt.Errorf("%w: %s", ErrManyMail, strings.Join(names, ", "))
	}
	return can[0], nil
}

// Send puts a letter before the owner, or sends it where they have allowed that for good.
func (s *Service) Send(ctx context.Context, scope Scope, letter Letter) (string, error) {
	if !s.holds(scope) {
		return "", errors.New("nobody can be asked here")
	}
	if _, err := cards.Recipients("To", letter.To); err != nil {
		return "", err
	}
	c, err := s.mailer(scope, letter.Connection)
	if err != nil {
		return "", err
	}
	if _, err := s.permit(c, scope, false); err != nil {
		return "", err
	}
	in := accounts.Request{Method: "POST", Header: http.Header{"Content-Type": {"application/json"}}}
	var body any
	if c.Service == "google" {
		raw, err := letter.mail()
		if err != nil {
			return "", err
		}
		in.URL, body = gmailSend, struct {
			Raw    string `json:"raw"`
			Thread string `json:"threadId,omitempty"`
		}{base64.URLEncoding.EncodeToString(raw), letter.Thread}
	} else {
		message := graphMail{Subject: letter.Subject, Body: &graphBody{Type: "text", Content: letter.Text}}
		if err := message.edit(cards.DraftText{To: letter.To, Subject: letter.Subject}); err != nil {
			return "", err
		}
		for _, file := range letter.Files {
			data, err := json.Marshal(map[string]any{"@odata.type": "#microsoft.graph.fileAttachment", "name": file.Name, "contentType": file.Mime, "contentBytes": file.Data})
			if err != nil {
				return "", err
			}
			message.Attachments = append(message.Attachments, data)
		}
		in.URL, body = graphSend, map[string]any{"message": message}
	}
	if in.Body, err = json.Marshal(body); err != nil {
		return "", err
	}
	client, err := s.client(c)
	if err != nil {
		return "", err
	}
	if err := s.reachable(c, client.Service, in.URL, true); err != nil {
		return "", err
	}
	names := []string{}
	for _, file := range letter.Files {
		names = append(names, file.Name)
	}
	detail := fmt.Sprintf("To: %s\nSubject: %s\nFiles: %s\n\n%s", letter.To, letter.Subject, strings.Join(names, ", "), letter.Text)
	held := heldRequest{Account: c.Account, Request: in, About: letter.About, Repeats: letter.Repeats, Written: letter.fingerprint()}
	if said, waits, err := s.waits(scope, c, letter, detail, held); err != nil || waits {
		return said, err
	}
	return s.hold(scope, c, requestKind, letter.Reason, detail, held)
}

func (l Letter) fingerprint() string {
	data, _ := json.Marshal([]any{l.To, l.Subject, l.Text, l.Files, l.Thread})
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// waits finds the letter about the same that the owner has not answered yet. One that is as it
// was written then stays, with what the owner changed on it, and another one takes its place.
func (s *Service) waits(scope Scope, c Connection, letter Letter, detail string, held heldRequest) (string, bool, error) {
	if letter.About == nil {
		return "", false, nil
	}
	waiting, err := s.options.Approvals.WaitingHeld()
	if err != nil {
		return "", false, err
	}
	origin := scope.origin(c)
	for _, r := range waiting {
		var other heldRequest
		if r.Kind != requestKind || r.Connection != c.ID || !sameAsker(r.Shared, origin.Shared) || json.Unmarshal(r.Payload, &other) != nil || !bytes.Equal(other.About, letter.About) || other.Account != c.Account {
			continue
		}
		if other.Written == held.Written {
			return "This mail waits for the owner already, so nothing was added", true, nil
		}
		card := r.Card
		card.Detail, card.Reason = detail, clip(strings.TrimSpace(letter.Reason), 500)
		if card.Payload, err = json.Marshal(held); err != nil {
			return "", false, err
		}
		if r, err = s.options.Approvals.Revise(r.ID, r.Hash, card); err != nil {
			return "", false, err
		}
		return r.WaitText() + ". It took the place of the mail that was waiting", true, nil
	}
	return "", false, nil
}

func sameAsker(a, b *approvals.Shared) bool {
	return a == nil && b == nil || a != nil && b != nil && a.Channel == b.Channel && a.Sender == b.Sender && a.OwnerDecides == b.OwnerDecides
}

const (
	gmailSend = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
	graphSend = "https://graph.microsoft.com/v1.0/me/sendMail"
)

func (l Letter) mail() ([]byte, error) {
	var out bytes.Buffer
	parts := multipart.NewWriter(&out)
	if id := strings.TrimSpace(l.ReplyTo); id != "" && !strings.ContainsAny(id, " \r\n\t") {
		fmt.Fprintf(&out, "In-Reply-To: %s\r\nReferences: %s\r\n", id, id)
	}
	fmt.Fprintf(&out, "To: %s\r\nMime-Version: 1.0\r\nContent-Type: %s\r\n\r\n", "nobody@example.com", mime.FormatMediaType("multipart/mixed", map[string]string{"boundary": parts.Boundary()}))
	part, err := parts.CreatePart(textproto.MIMEHeader{"Content-Type": {"text/plain; charset=utf-8"}})
	if err != nil {
		return nil, err
	}
	if _, err := part.Write([]byte("-")); err != nil {
		return nil, err
	}
	for _, file := range l.Files {
		part, err := parts.CreatePart(textproto.MIMEHeader{"Content-Type": {file.Mime}, "Content-Disposition": {mime.FormatMediaType("attachment", map[string]string{"filename": file.Name})}, "Content-Transfer-Encoding": {"base64"}})
		if err != nil {
			return nil, err
		}
		text := base64.StdEncoding.EncodeToString(file.Data)
		for len(text) > 0 {
			n := min(len(text), 76)
			if _, err := part.Write([]byte(text[:n] + "\r\n")); err != nil {
				return nil, err
			}
			text = text[n:]
		}
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}
	// The card's own way to write a mail does the names, the words and the line ends.
	return cards.EditMail(out.Bytes(), cards.DraftText{To: l.To, Subject: l.Subject, Body: l.Text})
}
