package channels

import (
	"context"
	"encoding/json"
	"fmt"

	"kami/internal/approvals"
	"kami/internal/cards"
)

// postKind names a post that waits for the owner. An ordinary reply in a channel
// is not held.
const postKind = "channel.post"

type heldPost struct {
	Channel string `json:"channel"`
	Text    string `json:"text"`
}

// hold saves a post for the owner to decide on. The channel is the connection of
// the request, so removing the channel withdraws it. It returns what to tell the agent.
func (s *Service) hold(origin approvals.Origin, id, text string) (string, error) {
	ch, text, err := s.postable(id, text)
	if err != nil {
		return "", err
	}
	c, err := s.store.connection(ch.ConnectionID)
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(heldPost{ch.ID, text})
	if err != nil {
		return "", err
	}
	origin.Connection = ch.ID
	r, err := s.options.Approvals.Create(approvals.Draft{Kind: postKind, Origin: origin,
		Card: approvals.Card{Title: fmt.Sprintf("Post in %q on %s?", ch.Name, serviceName(c.Service)), Detail: text, Payload: data}})
	return r.WaitText(), err
}

// WaitingDraft shows a post that waits for the owner as a message they can edit. r
// needs its Payload.
func (s *Service) WaitingDraft(r approvals.Request) (cards.Draft, bool) {
	var held heldPost
	if r.Kind != postKind || json.Unmarshal(r.Payload, &held) != nil {
		return cards.Draft{}, false
	}
	ch, err := s.store.channel(held.Channel)
	if err != nil {
		return cards.Draft{}, false
	}
	draft := cards.Draft{ID: r.ID, Hash: r.Hash, DraftText: cards.DraftText{To: ch.Name, Body: held.Text}, Fixed: []string{"to"}}
	if c, err := s.store.connection(ch.ConnectionID); err == nil {
		draft.Account = serviceName(c.Service)
	}
	return draft, true
}

// lasting lets the owner allow every post of a scheduled task in one channel.
func (s *Service) lasting(r approvals.Request) (approvals.Lasting, bool) {
	var held heldPost
	if json.Unmarshal(r.Payload, &held) != nil {
		return approvals.Lasting{}, false
	}
	ch, err := s.store.channel(held.Channel)
	return approvals.Lasting{What: approvals.Same(r.Kind, ch.ConnectionID, ch.ID), Name: ch.Name, Message: true}, err == nil
}

// editHeld writes the owner's text into a held post.
func (s *Service) editHeld(r approvals.Request, text cards.DraftText) (approvals.Card, error) {
	var held heldPost
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return approvals.Card{}, err
	}
	_, body, err := s.postable(held.Channel, text.Body)
	if err != nil {
		return approvals.Card{}, fmt.Errorf("%w: %w", approvals.ErrInvalid, err)
	}
	card := r.Card
	card.Detail, held.Text = body, body
	card.Payload, err = json.Marshal(held)
	return card, err
}

// postHeld hands an allowed post to the outbox, which delivers it.
func (s *Service) postHeld(_ context.Context, r approvals.Request) (string, error) {
	var held heldPost
	err := json.Unmarshal(r.Payload, &held)
	if err == nil {
		err = s.Post(held.Channel, held.Text)
	}
	if err != nil { // Post saves all of a message or nothing.
		return "", fmt.Errorf("%w: %w", approvals.ErrNotMade, err)
	}
	return "The message was handed to the service for delivery.", nil
}
