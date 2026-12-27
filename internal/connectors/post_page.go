package connectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"kami/harness/agent"
	"kami/harness/clock"
	"kami/internal/approvals"
	"kami/internal/cards"
)

// PostTools are for the pages of Apps, which show a post as each network will and let the
// owner write in it. The model has publish instead. None of them posts anything: that is
// a button of Kami's own. Unless the scope has all connections,
// they reach only the posts whose networks are all in it.
func (s *Service) PostTools(scope Scope) []agent.Tool {
	tools := []agent.Tool{pageTool{s, scope, "post_read"}, pageTool{s, scope, "post_picture"}}
	if !scope.ReadOnly {
		tools = append(tools, pageTool{s, scope, "post_edit"})
	}
	return tools
}

type pageTool struct {
	service *Service
	scope   Scope
	name    string
}

type pageArgs struct {
	ID         string `json:"id"`
	Version    string `json:"version"`
	Connection string `json:"connection"`
	Picture    string `json:"picture"`
	Width      int    `json:"width"`
	cards.PostEdit
}

// pagePictureWidth is the widest picture a page gets. It holds it as text.
const pagePictureWidth = 1080

func (t pageTool) Spec() agent.ToolSpec {
	switch t.name {
	case "post_read":
		return agent.ToolSpec{Name: t.name, Description: "Read a post for social networks: its hash, which is its version, the shared text, and what each network gets, with its limit and problem. Without id: the posts that wait and those of the last 30 days.",
			Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{"id":{"type":"string"}}}`)}
	case "post_edit":
		return agent.ToolSpec{Name: t.name, Description: "Save what the owner wrote in a waiting post. text is shared; a network's own text is null when it uses that one. Pictures that are left out are removed. When the post has another version by now, nothing is saved and the answer has changed:true with the post as it is.",
			Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["id","version","text","pictures","targets"],"properties":{"id":{"type":"string"},"version":{"type":"string"},"text":{"type":"string"},"pictures":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["hash","alt"],"properties":{"hash":{"type":"string"},"alt":{"type":"string"}}}},"targets":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["connection","on","text"],"properties":{"connection":{"type":"string"},"on":{"type":"boolean"},"text":{"type":["string","null"]}}}}}}`)}
	}
	return agent.ToolSpec{Name: t.name, Description: `A picture of a post as a data address: one that is prepared for a network, by its id in the post, or the account's own with picture "profile".`,
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["id","connection","picture"],"properties":{"id":{"type":"string"},"connection":{"type":"string"},"picture":{"type":"string"},"width":{"type":"integer","minimum":1,"maximum":1080}}}`)}
}

func (t pageTool) arguments(raw json.RawMessage) (a pageArgs, err error) {
	if err = strict(raw, &a); err == nil && a.ID == "" && t.name != "post_read" {
		err = errors.New("name the post")
	}
	return a, err
}

func (t pageTool) Validate(raw json.RawMessage) error { _, err := t.arguments(raw); return err }

func (t pageTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	a, err := t.arguments(raw)
	if err != nil {
		return "", err
	}
	if a.ID == "" {
		posts, err := t.service.recentPosts()
		if err != nil {
			return "", err
		}
		return page(map[string]any{"posts": slices.DeleteFunc(posts, func(p cards.Post) bool { return !t.reaches(p) })})
	}
	post, err := t.service.Post(a.ID)
	if err != nil {
		return "", err
	}
	if !t.reaches(post) {
		return "", ErrNotFound
	}
	switch t.name {
	case "post_read":
		return page(post)
	case "post_edit":
		a.PostEdit.Hash = a.Version
		post, err = t.service.EditPost(ctx, a.ID, a.PostEdit)
		if err != nil && !errors.Is(err, errOld) {
			return "", err
		}
		return page(map[string]any{"changed": err != nil, "post": post})
	}
	return t.picture(ctx, post, a)
}

func page(v any) (string, error) {
	data, err := json.Marshal(v)
	return string(data), err
}

func (t pageTool) reaches(post cards.Post) bool {
	return t.scope.All || !slices.ContainsFunc(post.Targets, func(one cards.PostTarget) bool { return !slices.Contains(t.scope.Connections, one.Connection) })
}

// picture gives only what belongs to the post.
func (t pageTool) picture(ctx context.Context, post cards.Post, a pageArgs) (string, error) {
	i := slices.IndexFunc(post.Targets, func(one cards.PostTarget) bool { return one.Connection == a.Connection })
	if i < 0 {
		return "", ErrNotFound
	}
	target := post.Targets[i]
	var data []byte
	var kind string
	var err error
	switch {
	case a.Picture == "profile":
		data, kind, err = t.service.avatar(ctx, a.Connection)
	case slices.ContainsFunc(target.Pictures, func(p cards.PostPrepared) bool { return p.ID == a.Picture }), target.Link != nil && target.Link.Picture != "" && target.Link.Picture == a.Picture:
		width := a.Width
		if width <= 0 {
			width = pagePictureWidth
		}
		data, kind, err = t.service.smaller(a.Picture, min(width, pagePictureWidth))
	default:
		err = ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return "data:" + kind + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

// recentPosts lists the posts that wait and those of the last 30 days, the newest first.
func (s *Service) recentPosts() ([]cards.Post, error) {
	out := []cards.Post{}
	if s.options.Approvals != nil {
		waiting, err := s.options.Approvals.Waiting()
		if err != nil {
			return nil, err
		}
		for _, r := range waiting {
			if r.Kind != postKind {
				continue
			}
			held, err := s.options.Approvals.Held(r.ID)
			if errors.Is(err, approvals.ErrNotFound) {
				continue // It was answered just now.
			}
			if err != nil {
				return nil, err
			}
			if post, ok := s.WaitingPost(held); ok && held.State == approvals.Waiting {
				out = append(out, post)
			}
		}
		slices.Reverse(out)
	}
	saved, err := s.posts.posts("created>=?", clock.Now().Add(-30*24*time.Hour).UnixMilli())
	slices.Reverse(saved)
	for _, one := range saved {
		out = append(out, s.viewSaved(one))
	}
	return out, err
}

// CanPost tells whether an account is connected that takes posts.
func (s *Service) CanPost() (bool, error) {
	list, err := s.store.connections()
	return slices.ContainsFunc(list, func(c Connection) bool { _, ok := poster(c); return ok }), err
}
