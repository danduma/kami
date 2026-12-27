package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

// postKind is a post for one or more social networks. While it waits for the owner, it is
// only the payload of its request.
const postKind = "post"

type heldPost struct {
	Text     string        `json:"text"`
	Pictures []heldPicture `json:"pictures,omitempty"`
	Targets  []heldTarget  `json:"targets"`
}

type heldPicture struct {
	Hash   string `json:"hash"`
	Name   string `json:"name"`
	Alt    string `json:"alt"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

type heldTarget struct {
	Connection string  `json:"connection"`
	Account    string  `json:"account"`
	On         bool    `json:"on"`
	Text       *string `json:"text,omitempty"` // Its own, instead of the shared one.
}

func (h heldPost) text(t heldTarget) string {
	if t.Text != nil {
		return *t.Text
	}
	return h.Text
}

// poster returns the service of a connection on a network that takes posts.
func poster(c Connection) (accounts.Service, bool) {
	service, _ := accounts.Find(c.Service)
	return service, service.Poster != nil && c.Method != SignIn
}

// profile is how the account looks on its network, as it was last read. With refresh, an
// older one is read again.
func (s *Service) profile(ctx context.Context, c Connection, refresh bool) accounts.Profile {
	var raw string
	var read int64
	profile := accounts.Profile{Name: c.Account}
	known := s.posts.db.QueryRow("SELECT data,read FROM profiles WHERE connection=?", c.ID).Scan(&raw, &read) == nil && json.Unmarshal([]byte(raw), &profile) == nil
	if !refresh || known && clock.Now().UnixMilli()-read < (24*time.Hour).Milliseconds() {
		return profile
	}
	client, err := s.client(c)
	if err != nil {
		return profile
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	next, err := client.Service.Profile(ctx, client)
	if err != nil {
		s.options.Log.Warn("read a profile", "connection", c.ID, "error", s.options.Credentials.Redact(err.Error()))
		return profile
	}
	data, _ := json.Marshal(next)
	if _, err := s.posts.db.Exec("INSERT OR REPLACE INTO profiles(connection,data,read) VALUES(?,?,?)", c.ID, string(data), clock.Now().UnixMilli()); err != nil {
		s.options.Log.Error("save a profile", "connection", c.ID, "error", err)
	}
	return next
}

func (s *Service) postForm(service accounts.Service, profile accounts.Profile) accounts.PostForm {
	form := service.Poster.Form
	if profile.Form != nil { // The server has limits of its own.
		form = *profile.Form
		form.LinkCard = service.Poster.Form.LinkCard
	}
	return form
}

func problem(text string, values ...any) *cards.PostProblem {
	p := &cards.PostProblem{Text: text}
	for i := 0; i+1 < len(values); i += 2 {
		if p.Values == nil {
			p.Values = map[string]any{}
		}
		p.Values[values[i].(string)] = values[i+1]
	}
	return p
}

// target works out one network of a post: what goes out, and what is in the way.
func (s *Service) target(held heldPost, t heldTarget) cards.PostTarget {
	text := held.text(t)
	out := cards.PostTarget{Connection: t.Connection, On: t.On, Own: t.Text != nil, Text: text, Parts: parts(text), Name: t.Account, State: "waiting", Pictures: []cards.PostPrepared{}}
	c, err := s.store.connection(t.Connection)
	if err != nil {
		out.Network, out.Problem = t.Connection, problem("This connection was removed.")
		return out
	}
	service, ok := poster(c)
	out.Service, out.Network = c.Service, service.Name
	if !ok {
		out.Problem = problem("This plugin was uninstalled.")
		return out
	}
	profile := s.profile(context.Background(), c, false)
	form := s.postForm(service, profile)
	out.Name, out.Handle, out.Avatar = profile.Name, profile.Handle, profile.Picture != ""
	out.Length, out.Limit = form.Length(text), form.Limit
	for _, p := range held.Pictures {
		made, err := s.prepare(p.Hash, form.Pictures)
		if err != nil {
			s.options.Log.Error("prepare a picture", "error", err)
			out.Problem = problem("A picture cannot be prepared for this network.")
			continue
		}
		out.Pictures = append(out.Pictures, cards.PostPrepared{ID: made.ID, Alt: p.Alt, Width: made.Width, Height: made.Height})
	}
	if card := s.linkCard(form, held, text); card != nil {
		out.Link = &cards.PostLink{URL: card.URL, Title: card.Title, Description: card.Description}
		if card.Picture != nil {
			out.Link.Picture = card.Picture.ID
		}
	}
	switch _, err := s.changeable(c.ID, t.Account); {
	case err != nil:
		out.Problem = problem(strings.TrimPrefix(err.Error(), approvals.ErrNotMade.Error()+": "))
	case strings.TrimSpace(text) == "" && len(held.Pictures) == 0:
		out.Problem = problem("There is nothing to post yet.")
	case out.Length > out.Limit:
		out.Problem = problem("{count} characters too many", "count", out.Length-out.Limit)
	case form.Pictures.Required && len(held.Pictures) == 0:
		out.Problem = problem("{network} needs a picture.", "network", service.Name)
	case len(held.Pictures) > form.Pictures.Max:
		out.Problem = problem("At most {count} pictures", "count", form.Pictures.Max)
	case form.Pictures.Public && len(held.Pictures) > 0 && !s.canPublishPictures():
		out.Problem = problem("{network} needs a public address for pictures. Open Kami through its public address, or connect Dropbox with changes allowed.", "network", service.Name)
	}
	return out
}

func parts(text string) []cards.PostPart {
	out, at := []cards.PostPart{}, 0
	for _, mark := range accounts.Marks(text) {
		if mark.Start > at {
			out = append(out, cards.PostPart{Text: text[at:mark.Start]})
		}
		out = append(out, cards.PostPart{Text: mark.Text, Kind: mark.Kind})
		at = mark.End
	}
	if at < len(text) {
		out = append(out, cards.PostPart{Text: text[at:]})
	}
	return out
}

func (s *Service) viewPost(held heldPost) cards.Post {
	out := cards.Post{State: "waiting", Text: held.Text, Pictures: []cards.PostPicture{}, Targets: make([]cards.PostTarget, len(held.Targets))}
	for _, p := range held.Pictures {
		out.Pictures = append(out.Pictures, cards.PostPicture(p))
	}
	var work sync.WaitGroup
	for i, t := range held.Targets {
		work.Go(func() { out.Targets[i] = s.target(held, t) })
	}
	work.Wait()
	return out
}

// WaitingPost returns the post that a request sends when it is allowed. r needs its
// Payload.
func (s *Service) WaitingPost(r approvals.Request) (cards.Post, bool) {
	var held heldPost
	if r.Kind != postKind || json.Unmarshal(r.Payload, &held) != nil {
		return cards.Post{}, false
	}
	post := s.viewPost(held)
	post.ID, post.Hash, post.Reason = r.ID, r.Hash, r.Reason
	return post, true
}

func (s *Service) viewSaved(saved savedPost) cards.Post {
	post := s.viewPost(saved.Held)
	post.ID, post.State = saved.ID, "posting"
	if saved.Finished > 0 {
		post.State = "finished"
	}
	post.Targets = slices.DeleteFunc(post.Targets, func(t cards.PostTarget) bool { return !t.On })
	for i := range post.Targets {
		t := &post.Targets[i]
		for _, now := range saved.Targets {
			if now.Connection != t.Connection {
				continue
			}
			t.State, t.URL, t.Problem = now.State, now.URL, nil
			if now.Problem != "" {
				t.Problem = problem(now.Problem)
			}
			if now.State == targetPending || now.State == targetPosting {
				post.State = "posting"
			}
		}
	}
	return post
}

// OpenPosts lists the posts of a chat that were allowed and still need something: they
// are being sent, or a network did not take one.
func (s *Service) OpenPosts(chat string) ([]cards.Post, error) {
	list, err := s.posts.posts("chat=? AND (finished=0 OR id IN (SELECT post FROM post_targets WHERE state NOT IN ('posted','left')))", chat)
	out := []cards.Post{}
	for _, saved := range list {
		out = append(out, s.viewSaved(saved))
	}
	return out, err
}

// Post returns a post, whether it waits or was sent.
func (s *Service) Post(id string) (cards.Post, error) {
	if saved, err := s.posts.post(id); err == nil {
		return s.viewSaved(saved), nil
	} else if !errors.Is(err, ErrNotFound) {
		return cards.Post{}, err
	}
	if s.options.Approvals == nil {
		return cards.Post{}, ErrNotFound
	}
	r, err := s.options.Approvals.Held(id)
	if errors.Is(err, approvals.ErrNotFound) {
		return cards.Post{}, ErrNotFound
	}
	if err != nil {
		return cards.Post{}, err
	}
	post, ok := s.WaitingPost(r)
	if !ok || r.State != approvals.Waiting {
		return post, ErrNotFound
	}
	return post, nil
}

// errOld: an edit was made from an older version of the post.
var errOld = errors.New("post_changed")

// EditPost saves what the owner changed in a waiting post, and returns it as it is then.
// With errOld it returns the current one.
func (s *Service) EditPost(ctx context.Context, id string, edit cards.PostEdit) (cards.Post, error) {
	if s.options.Approvals == nil {
		return cards.Post{}, ErrNotFound
	}
	r, err := s.options.Approvals.Held(id)
	if errors.Is(err, approvals.ErrNotFound) || err == nil && (r.Kind != postKind || r.State != approvals.Waiting) {
		return cards.Post{}, ErrNotFound
	}
	if err != nil {
		return cards.Post{}, err
	}
	var held heldPost
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return cards.Post{}, err
	}
	if r.Hash != edit.Hash {
		post, _ := s.WaitingPost(r)
		return post, errOld
	}
	next := heldPost{Text: clean(edit.Text), Targets: held.Targets}
	for _, want := range edit.Pictures {
		i := slices.IndexFunc(held.Pictures, func(p heldPicture) bool { return p.Hash == want.Hash })
		if i < 0 {
			return cards.Post{}, invalid("this post has no such picture")
		}
		p := held.Pictures[i]
		p.Alt = clip(clean(want.Alt), 2000)
		next.Pictures = append(next.Pictures, p)
	}
	next.Targets = slices.Clone(held.Targets)
	for _, want := range edit.Targets {
		i := slices.IndexFunc(next.Targets, func(t heldTarget) bool { return t.Connection == want.Connection })
		if i < 0 {
			return cards.Post{}, invalid("this post has no such network")
		}
		next.Targets[i].On, next.Targets[i].Text = want.On, want.Text
	}
	r, err = s.revisePost(ctx, r, edit.Hash, next)
	if errors.Is(err, approvals.ErrChanged) {
		if now, e := s.options.Approvals.Held(id); e == nil {
			post, _ := s.WaitingPost(now)
			return post, errOld
		}
	}
	if err != nil {
		return cards.Post{}, err
	}
	post, _ := s.WaitingPost(r)
	return post, nil
}

func (s *Service) revisePost(ctx context.Context, r approvals.Request, hash string, held heldPost) (approvals.Request, error) {
	s.readLinks(ctx, held)
	card, err := s.postCard(held, r.Reason)
	if err != nil {
		return r, err
	}
	return s.options.Approvals.Revise(r.ID, hash, card)
}

// postCard says in words what the post is, for every place that shows no previews.
func (s *Service) postCard(held heldPost, reason string) (approvals.Card, error) {
	data, err := json.Marshal(held)
	if err != nil {
		return approvals.Card{}, err
	}
	networks, detail := []string{}, []string{}
	for _, t := range held.Targets {
		if !t.On {
			continue
		}
		c, _ := s.store.connection(t.Connection)
		service, _ := accounts.Find(c.Service)
		networks = append(networks, service.Name)
		detail = append(detail, strings.TrimSpace(service.Name+" "+t.Account)+":\n"+held.text(t))
	}
	for i, p := range held.Pictures {
		detail = append(detail, strings.TrimSpace(fmt.Sprintf("Picture %d: %s. %s", i+1, p.Name, p.Alt)))
	}
	title := "Post to " + listed(networks) + "?"
	if len(networks) == 0 {
		title = "Post this?"
	}
	return approvals.Card{Title: title, Reason: clip(strings.TrimSpace(reason), 500), Detail: strings.Join(detail, "\n\n"), Payload: data}, nil
}

func listed(names []string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}
