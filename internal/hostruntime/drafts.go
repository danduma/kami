package hostruntime

import "kami/internal/cards"

// WaitingDrafts lists the messages in one chat that wait for the owner to send them.
func (h *NativeHost) WaitingDrafts(sessionID string) ([]cards.Draft, error) {
	drafts := []cards.Draft{}
	if h.Drafts == nil {
		return drafts, nil
	}
	found, err := h.Drafts(sessionID)
	return append(drafts, found...), err
}

// OpenPosts lists the posts for social networks in one chat that wait for the owner, are
// being sent, or did not reach a network.
func (h *NativeHost) OpenPosts(sessionID string) ([]cards.Post, error) {
	posts := []cards.Post{}
	if h.Posts == nil {
		return posts, nil
	}
	found, err := h.Posts(sessionID)
	return append(posts, found...), err
}

// DraftsChanged sends the connected clients the drafts and posts of one chat as they are
// now. Call it after one was saved, edited, answered, withdrawn or sent.
func (h *NativeHost) DraftsChanged(sessionID string) error {
	h.draftsMu.Lock()
	defer h.draftsMu.Unlock()
	drafts, err := h.WaitingDrafts(sessionID)
	if err != nil {
		return err
	}
	posts, err := h.OpenPosts(sessionID)
	if err != nil {
		return err
	}
	h.PublishSessionEvent(sessionID, "drafts.state", map[string]any{"drafts": drafts, "posts": posts})
	return nil
}
