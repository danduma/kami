package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/approvals"
	"kami/thirdparty/accounts"
)

// carryPost posts what the owner allowed. After a restart it is called again, and goes on
// where it was.
func (s *Service) carryPost(ctx context.Context, r approvals.Request) (string, error) {
	var held heldPost
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return "", notMade(err)
	}
	if err := s.posts.begin(r.ID, r.Chat, true, held); err != nil {
		return "", notMade(err)
	}
	return s.sendPost(ctx, r.ID)
}

// sendPost posts to every network that is still open, all at the same time.
func (s *Service) sendPost(ctx context.Context, id string) (string, error) {
	saved, err := s.posts.post(id)
	if err != nil {
		return "", err
	}
	s.readLinks(ctx, saved.Held)
	var work sync.WaitGroup
	for _, t := range saved.Targets {
		if t.State == targetPending || t.State == targetPosting {
			work.Go(func() { s.postOne(ctx, saved, t.Connection) })
		}
	}
	work.Wait()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err := s.posts.finish(id); err != nil {
		return "", err
	}
	s.options.PostChanged(saved.Chat)
	if saved, err = s.posts.post(id); err != nil {
		return "", err
	}
	return s.outcome(saved)
}

// outcome says what came of a post, for the chat.
func (s *Service) outcome(saved savedPost) (string, error) {
	lines, posted, unclear := []string{}, 0, 0
	for _, t := range saved.Targets {
		name := t.Connection
		if c, err := s.store.connection(t.Connection); err == nil {
			service, _ := accounts.Find(c.Service)
			name = service.Name
		}
		switch t.State {
		case targetPosted:
			posted++
			lines = append(lines, strings.TrimSpace(name+": posted. "+t.URL))
		case targetFailed:
			lines = append(lines, name+": not posted. "+t.Problem)
		case targetUnclear:
			unclear++
			lines = append(lines, name+": nobody knows whether it was posted. "+t.Problem)
		}
	}
	text := strings.Join(lines, "\n")
	if posted < len(saved.Targets) {
		text += "\nThe card in the chat lets the user try the others again."
	}
	switch {
	case unclear > 0:
		return "", errors.New(text)
	case posted == 0:
		return "", notMade(errors.New(text))
	}
	return text, nil
}

// postOne posts to one network. Every step is saved before the next.
func (s *Service) postOne(ctx context.Context, saved savedPost, connection string) {
	settle := func(state, url string, err error) {
		text := ""
		if err != nil {
			text = clip(s.options.Credentials.Redact(strings.TrimPrefix(err.Error(), approvals.ErrNotMade.Error()+": ")), 400)
		}
		if _, err := s.posts.move(saved.ID, connection, []string{targetPending, targetPosting}, state, url, text); err != nil {
			s.options.Log.Error("save what came of a post", "post", saved.ID, "connection", connection, "error", err)
		}
		s.options.PostChanged(saved.Chat)
	}
	settle(targetPosting, "", nil)
	steps := postSteps{s.posts, saved.ID, connection}
	client, post, release, err := s.outgoing(ctx, saved, connection)
	defer release()
	if ctx.Err() != nil {
		return // Kami stops, and goes on with it at the next start.
	}
	if err != nil {
		if steps.Get(accounts.Sending) != "" {
			settle(targetUnclear, "", err)
		} else {
			settle(targetFailed, "", err)
		}
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	// look says whether a post is there that may have gone out.
	look := func(cause error) (settled bool) {
		url, known, err := client.Service.Poster.Find(ctx, client, post, steps)
		switch {
		case ctx.Err() == context.Canceled:
			return true
		case err != nil || !known:
			settle(targetUnclear, "", cause)
			return true
		case url != "":
			settle(targetPosted, url, nil)
			return true
		}
		if err := steps.Set(accounts.Sending, ""); err != nil {
			settle(targetUnclear, "", err)
			return true
		}
		return false
	}
	if steps.Get(accounts.Sending) != "" && look(errors.New("Kami stopped while it was posting.")) {
		return
	}
	url, err := client.Service.Poster.Publish(ctx, client, post, steps)
	switch {
	case err == nil:
		settle(targetPosted, url, nil)
	case ctx.Err() == context.Canceled:
	case steps.Get(accounts.Sending) == "" || !look(err):
		settle(targetFailed, "", err)
	}
}

// outgoing makes what a network gets of a post. Call release when it was sent.
func (s *Service) outgoing(ctx context.Context, saved savedPost, connection string) (client *accounts.Client, post accounts.Post, release func(), err error) {
	release = func() {}
	i := slices.IndexFunc(saved.Targets, func(t savedTarget) bool { return t.Connection == connection })
	t := saved.Targets[i]
	c, err := s.changeable(connection, t.Account)
	if err != nil {
		return nil, post, release, err
	}
	service, ok := poster(c)
	if !ok {
		return nil, post, release, errors.New("the plugin was uninstalled")
	}
	if client, err = s.client(c); err != nil {
		return nil, post, release, err
	}
	form := s.postForm(service, s.profile(ctx, c, false))
	post = accounts.Post{ID: saved.ID, Text: t.Text, Marks: accounts.Marks(t.Text), Pictures: []accounts.Picture{}, Link: s.linkCard(form, saved.Held, t.Text)}
	read := func(id string) ([]byte, error) { return os.ReadFile(s.postFile("prepared", id)) }
	for _, p := range saved.Held.Pictures {
		made, err := s.prepare(p.Hash, form.Pictures)
		if err != nil {
			return nil, post, release, err
		}
		picture := accounts.Picture{ID: made.ID, Type: made.Type, Width: made.Width, Height: made.Height, Size: made.Size, Alt: p.Alt}
		if picture.Data, err = read(made.ID); err != nil {
			return nil, post, release, err
		}
		if form.Pictures.Public {
			address, end, err := s.publish(ctx, picture)
			if err != nil {
				release()
				return nil, post, func() {}, err
			}
			before := release
			release = func() { before(); end() }
			picture.Address = address
		}
		post.Pictures = append(post.Pictures, picture)
	}
	if post.Link != nil && post.Link.Picture != nil {
		if post.Link.Picture.Data, err = read(post.Link.Picture.ID); err != nil {
			post.Link.Picture = nil
		}
	}
	return client, post, release, nil
}

// SettlePost does what the owner chose for a network that did not take a post: try it
// again, say that the post is there, or leave it.
func (s *Service) SettlePost(id, connection, action string) error {
	saved, err := s.posts.post(id)
	if err != nil {
		return err
	}
	var moved bool
	switch action {
	case "retry":
		// Look again whether it is there only if it may be: the owner has looked by now.
		if moved, err = s.posts.move(id, connection, []string{targetFailed, targetUnclear}, targetPending, "", ""); err == nil && moved {
			err = postSteps{s.posts, id, connection}.Set(accounts.Sending, "")
		}
	case "posted":
		moved, err = s.posts.move(id, connection, []string{targetUnclear}, targetPosted, "", "")
	case "leave":
		moved, err = s.posts.move(id, connection, []string{targetFailed, targetUnclear}, targetLeft, "", "")
	default:
		return invalid("unknown action")
	}
	if err != nil {
		return err
	}
	s.options.PostChanged(saved.Chat)
	if !moved || action != "retry" {
		return nil
	}
	release := clock.Hold()
	s.wait.Go(func() {
		defer release()
		s.postOne(s.ctx, saved, connection)
		if s.ctx.Err() != nil {
			return
		}
		now, err := s.posts.post(id)
		if err != nil {
			s.options.Log.Error("read a post", "post", id, "error", err)
			return
		}
		for _, t := range now.Targets {
			if t.Connection == connection && t.State == targetPosted && s.options.PostNews != nil {
				text := fmt.Sprintf("The user pressed Try again on the card of a post, and it was posted with the connection %s now: %s", connection, t.URL)
				if err := s.options.PostNews(s.ctx, now.Chat, id+"/"+connection, text); err != nil {
					s.options.Log.Error("tell a chat about its post", "post", id, "error", err)
				}
			}
		}
	})
	return nil
}

// resumePosts goes on with what was being posted when Kami stopped. Posts with a request
// are carried on by the approvals; these are the others, and single networks that the
// owner tried again.
func (s *Service) resumePosts() error {
	list, err := s.posts.posts("finished=0 AND asked=0 OR finished>0 AND id IN (SELECT post FROM post_targets WHERE state IN ('pending','posting'))")
	if err != nil {
		return err
	}
	for _, saved := range list {
		s.wait.Go(func() {
			text, err := s.sendPost(s.ctx, saved.ID)
			if s.ctx.Err() != nil || s.options.PostNews == nil {
				return
			}
			if err != nil {
				text = err.Error()
			}
			if err := s.options.PostNews(s.ctx, saved.Chat, saved.ID+"/resumed", "Kami restarted while it was posting, and went on with it. What came of it:\n"+text); err != nil {
				s.options.Log.Error("tell a chat about its post", "post", saved.ID, "error", err)
			}
		})
	}
	return nil
}

// ForgetPosts deletes the posts of a deleted chat from Kami, not from the networks.
func (s *Service) ForgetPosts(chat string) error {
	_, err := s.posts.db.Exec("DELETE FROM post_targets WHERE post IN (SELECT id FROM posts WHERE chat=?)", chat)
	_, e := s.posts.db.Exec("DELETE FROM posts WHERE chat=?", chat)
	return errors.Join(err, e)
}
