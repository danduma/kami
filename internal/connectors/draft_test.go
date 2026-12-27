package connectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"

	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

const sendMail = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"

const heldMail = "To: ana@example.com\r\nSubject: Friday\r\nIn-Reply-To: <1@example.com>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSee you at 9."

func mailBody(raw string) string {
	data, _ := json.Marshal(map[string]string{"raw": base64.URLEncoding.EncodeToString([]byte(raw)), "threadId": "t1"})
	return string(data)
}

func heldPost(address, body string) heldRequest {
	return heldRequest{Account: "me@example.com", Request: accounts.Request{Method: "POST", URL: address, Query: url.Values{}, Header: http.Header{}, Body: []byte(body)}}
}

func TestAHeldMailIsShownAndSentAsTheOwnerLeavesIt(t *testing.T) {
	d := newDesk(t)
	sent := make(chan approvals.Request, 1)
	// Stands for Gmail: it gets what would be sent.
	d.approvals.Register(requestKind, func(_ context.Context, r approvals.Request) (string, error) { sent <- r; return "Sent.", nil })
	google := Connection{ID: "google", Service: "google", Name: "Google", Account: "me@example.com"}
	for _, text := range []cards.DraftText{
		{To: "ana@example.com", Subject: "Friday", Body: "See you at 9."},
		{To: "bo@example.com", Cc: "ana@example.com", Subject: "Saturday", Body: "See you at 10.\nBo?"},
	} {
		held := heldPost(sendMail, mailBody(heldMail))
		if err := d.hold(mine("main"), google, requestKind, "They asked", requestDetail(apiArgs{}, held.Request), held); err != nil {
			t.Fatal(err)
		}
		list, err := d.approvals.WaitingIn("main")
		if err != nil || len(list) != 1 {
			t.Fatalf("%+v %v", list, err)
		}
		draft, ok := WaitingDraft(list[0])
		want := cards.Draft{ID: list[0].ID, Hash: list[0].Hash, Account: "me@example.com", DraftText: cards.DraftText{To: "ana@example.com", Subject: "Friday", Body: "See you at 9."}}
		if !ok || !reflect.DeepEqual(draft, want) {
			t.Fatalf("draft: %+v %v", draft, ok)
		}
		bad := text
		bad.To = "Ana"
		if _, err := d.approvals.AnswerEdited(draft.ID, draft.Hash, bad); !errors.Is(err, cards.ErrAddress) {
			t.Fatal(err)
		}
		answered, err := d.approvals.AnswerEdited(draft.ID, draft.Hash, text)
		if err != nil || !strings.Contains(answered.Detail, "To: ") || !strings.Contains(answered.Detail, text.Subject) {
			t.Fatalf("%+v %v", answered, err)
		}
		r := <-sent
		d.reported(t, approvals.Done)
		got, ok := WaitingDraft(r)
		if want.Hash, want.DraftText = r.Hash, text; !ok || !reflect.DeepEqual(got, want) {
			t.Fatalf("sent %+v, want %+v", got, want)
		}
		var out heldRequest
		var body map[string]string
		if err := errors.Join(json.Unmarshal(r.Payload, &out), json.Unmarshal(out.Request.Body, &body)); err != nil {
			t.Fatal(err)
		}
		if out.Account != "me@example.com" || out.Request.URL != sendMail || len(body) != 2 || body["threadId"] != "t1" {
			t.Fatalf("%+v %v", out, body)
		}
	}
}

// These keep the ordinary card, which shows the exact request.
func TestWhatADraftCannotShowIsNotADraft(t *testing.T) {
	good := heldPost(sendMail, mailBody(heldMail))
	withQuery, put := good, good
	withQuery.Request.Query = url.Values{"uploadType": {"media"}}
	put.Request.Method = "PUT"
	for name, held := range map[string]heldRequest{
		"another service":        heldPost("https://mail.example.com/gmail/v1/users/me/messages/send", mailBody(heldMail)),
		"another call":           heldPost("https://gmail.googleapis.com/gmail/v1/users/me/messages/import", mailBody(heldMail)),
		"another method":         put,
		"a query":                withQuery,
		"a query in the address": heldPost(sendMail+"?uploadType=media", mailBody(heldMail)),
		"another field":          heldPost(sendMail, strings.Replace(mailBody(heldMail), "threadId", "labelIds", 1)),
		"no mail":                heldPost(sendMail, `{"threadId":"t1"}`),
		"not base64":             heldPost(sendMail, `{"raw":"?"}`),
		"a hidden address":       heldPost(sendMail, mailBody("Reply-To: x@example.com\r\n"+heldMail)),
	} {
		payload, err := json.Marshal(held)
		if err != nil {
			t.Fatal(err)
		}
		r := approvals.Request{Draft: approvals.Draft{Kind: requestKind, Card: approvals.Card{Title: "Send?", Payload: payload}}}
		if draft, ok := WaitingDraft(r); ok {
			t.Errorf("%s: %+v", name, draft)
		}
		if _, err := editHeld(r, cards.DraftText{To: "ana@example.com"}); !errors.Is(err, approvals.ErrInvalid) {
			t.Errorf("%s can be edited: %v", name, err)
		}
	}
	payload, _ := json.Marshal(good)
	if _, ok := WaitingDraft(approvals.Request{Draft: approvals.Draft{Kind: toolKind, Card: approvals.Card{Payload: payload}}}); ok {
		t.Error("the call of a tool is a draft")
	}
}

func TestMessagesOfOtherServicesAreDraftsToo(t *testing.T) {
	const address = `{"emailAddress":{"address":"ana@example.com","name":"Ana Ruiz"}}`
	for name, test := range map[string]struct {
		url, body, sent string
		want            cards.Draft
		edit            cards.DraftText
	}{
		"Outlook": {"https://graph.microsoft.com/v1.0/me/sendMail",
			`{"message":{"subject":"Friday","body":{"contentType":"Text","content":"At 9."},"toRecipients":[` + address + `],"attachments":[{"@odata.type":"#microsoft.graph.fileAttachment","name":"map.pdf","contentBytes":"AA=="}]}}`,
			`{"message":{"subject":"Saturday","body":{"contentType":"Text","content":"At 10."},"toRecipients":[{"emailAddress":{"address":"bo@example.com"}}],"ccRecipients":[` + address + `],"attachments":[{"@odata.type":"#microsoft.graph.fileAttachment","name":"map.pdf","contentBytes":"AA=="}]}}`,
			cards.Draft{Account: "me@example.com", DraftText: cards.DraftText{To: "Ana Ruiz <ana@example.com>", Subject: "Friday", Body: "At 9."}, Attachments: []string{"map.pdf"}},
			cards.DraftText{To: "bo@example.com", Cc: "Ana Ruiz <ana@example.com>", Subject: "Saturday", Body: "At 10."}},
		"an answer in Outlook": {"https://graph.microsoft.com/v1.0/me/messages/AAMk=/reply", `{"message":{"toRecipients":[` + address + `]},"comment":"Yes."}`, `{"message":{"toRecipients":[` + address + `]},"comment":"Yes, at 9."}`,
			cards.Draft{Account: "me@example.com", DraftText: cards.DraftText{To: "Ana Ruiz <ana@example.com>", Body: "Yes."}},
			cards.DraftText{To: "Ana Ruiz <ana@example.com>", Body: "Yes, at 9."}},
		"Slack": {"https://slack.com/api/chat.postMessage", `{"channel":"C1","text":"Hello","thread_ts":"1.2"}`, `{"channel":"C1","text":"Hello, team","thread_ts":"1.2"}`,
			cards.Draft{Account: "me@example.com", DraftText: cards.DraftText{To: "C1", Body: "Hello"}, Fixed: []string{"to"}, Reason: "They asked"},
			cards.DraftText{To: "C1", Body: "Hello, team"}},
	} {
		payload, _ := json.Marshal(heldPost(test.url, test.body))
		r := approvals.Request{Draft: approvals.Draft{Kind: requestKind, Card: approvals.Card{Title: "Send?", Reason: "They asked", Payload: payload}}}
		if got, ok := WaitingDraft(r); !ok || !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: %+v %v", name, got, ok)
			continue
		}
		card, err := editHeld(r, test.edit)
		var out heldRequest
		if err = errors.Join(err, json.Unmarshal(card.Payload, &out)); err != nil || string(out.Request.Body) != test.sent {
			t.Errorf("%s: sent %s %v", name, out.Request.Body, err)
		}
		if _, ok := WaitingDraft(approvals.Request{Draft: approvals.Draft{Kind: requestKind, Card: card}}); !ok {
			t.Errorf("%s: no longer a draft after an edit", name)
		}
	}
	for name, held := range map[string]heldRequest{
		"HTML":                 heldPost("https://graph.microsoft.com/v1.0/me/sendMail", `{"message":{"body":{"contentType":"HTML","content":"<b>x</b>"},"toRecipients":[`+address+`]}}`),
		"unknown recipients":   heldPost("https://graph.microsoft.com/v1.0/me/messages/A/reply", `{"comment":"Yes."}`),
		"more than the text":   heldPost("https://slack.com/api/chat.postMessage", `{"channel":"C1","text":"Hello","blocks":[]}`),
		"another Slack method": heldPost("https://slack.com/api/chat.delete", `{"channel":"C1","text":"Hello"}`),
	} {
		payload, _ := json.Marshal(held)
		if draft, ok := WaitingDraft(approvals.Request{Draft: approvals.Draft{Kind: requestKind, Card: approvals.Card{Payload: payload}}}); ok {
			t.Errorf("%s: %+v", name, draft)
		}
	}
}
