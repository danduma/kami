package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/uuid"
	"kami/internal/approvals"
	"kami/internal/cards"

	"kami/harness/agent"
)

type postTool struct{ tool }

type postArgs struct {
	Text     *string `json:"text"`
	Pictures *[]struct {
		Path string `json:"path"`
		Alt  string `json:"alt"`
	} `json:"pictures"`
	Networks *[]struct {
		Connection string  `json:"connection"`
		Text       *string `json:"text"`
	} `json:"networks"`
	Reason  string `json:"reason"`
	Revise  string `json:"revise"`
	Version string `json:"version"`
}

// posters are the connections of a scope that can post.
func (t tool) posters() ([]Connection, error) {
	list, err := t.service.reach(t.scope)
	return slices.DeleteFunc(list, func(c Connection) bool { _, ok := poster(c); return !ok }), err
}

func (t postTool) Spec() agent.ToolSpec {
	list, _ := t.posters()
	about := []string{}
	for _, c := range list {
		service, _ := poster(c)
		form := t.service.postForm(service, t.service.profile(context.Background(), c, false))
		line := fmt.Sprintf("%s (%s): up to %d characters and %d pictures", c.ID, strings.TrimSpace(service.Name+" "+c.Account), form.Limit, form.Pictures.Max)
		if form.Pictures.Required {
			line += ", at least one"
		}
		if c.Access == ReadOnly {
			line += "; the user set this one to only read, so name it only if they want this post there. They decide with the button"
		}
		about = append(about, line)
	}
	return agent.ToolSpec{Name: "publish", Description: "Post on the user's social networks. By default nothing goes out yet: the user gets one card with a preview for each network, where they edit it and press Post. So call this as soon as you have a text, and do not write the text in the chat as well. " +
		"text is for all networks. Give a network a text of its own where that serves it better, such as a shorter one. Describe every picture in alt. Without networks, it goes to all that can post. " +
		"To change a post that waits, give its id in revise and its version, with only what changes. If the user edited it meanwhile, you get their text back and nothing is changed: work from that. " +
		"For answers to comments and for deleting a post, use connected_api.\nNetworks:\n" + strings.Join(about, "\n"),
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{"text":{"type":"string"},"pictures":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["path","alt"],"properties":{"path":{"type":"string","description":"File in your working directory"},"alt":{"type":"string","description":"What the picture shows, for people who cannot see it"}}}},"networks":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["connection"],"properties":{"connection":{"type":"string"},"text":{"type":"string","description":"Only for this network"}}}},"reason":{"type":"string","description":"One sentence, only if the user did not just ask for this post"},"revise":{"type":"string"},"version":{"type":"string"}}}`)}
}

func (t postTool) arguments(raw json.RawMessage) (postArgs, error) {
	var a postArgs
	if err := strict(raw, &a); err != nil {
		return a, err
	}
	if a.Revise == "" && (a.Text == nil || *a.Text == "") && a.Pictures == nil && a.Networks == nil {
		return a, errors.New("give the text")
	}
	if a.Revise != "" && a.Version == "" {
		return a, errors.New("give the version of the post that you want to change")
	}
	if a.Pictures != nil && len(*a.Pictures) > 0 {
		if t.scope.Workspace == "" {
			return a, errors.New("files are not available here")
		}
		for _, p := range *a.Pictures {
			if !filepath.IsLocal(p.Path) {
				return a, errors.New("name a picture inside your working directory")
			}
		}
	}
	return a, nil
}

func (t postTool) Validate(raw json.RawMessage) error { _, err := t.arguments(raw); return err }

func (t postTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	text, _, err := t.ExecutePresented(ctx, raw)
	return text, err
}

func (t postTool) ExecutePresented(ctx context.Context, raw json.RawMessage) (string, json.RawMessage, error) {
	a, err := t.arguments(raw)
	if err != nil {
		return "", nil, err
	}
	if a.Revise != "" {
		text, err := t.revise(ctx, a)
		return text, nil, err
	}
	held, err := t.fill(ctx, heldPost{}, a)
	if err != nil {
		return "", nil, err
	}
	// The policy is that of the connections: each network decides for itself.
	ask, notes, origin := false, []string{}, t.scope.Origin
	held.Targets = slices.DeleteFunc(held.Targets, func(target heldTarget) bool {
		c, err := t.service.store.connection(target.Connection)
		if err == nil {
			var one bool
			if one, err = t.service.permit(c, t.scope, false); err == nil {
				ask, origin = ask || one, t.scope.origin(c)
			}
		}
		if err != nil {
			notes = append(notes, target.Connection+": "+err.Error())
		}
		return err != nil
	})
	if len(held.Targets) == 0 {
		return "", nil, errors.New(strings.Join(notes, "\n"))
	}
	t.service.readLinks(ctx, held)
	card, err := t.service.postCard(held, a.Reason)
	if err != nil {
		return "", nil, err
	}
	note := ""
	if len(notes) > 0 {
		note = "\nNot in this post: " + strings.Join(notes, "; ")
	}
	if ask && t.service.holds(t.scope) {
		if len(held.Targets) > 1 {
			if origin.Connection = ""; origin.Shared != nil {
				origin.Shared.OwnerDecides = true // This is a copy.
			}
		}
		if origin.Shared == nil {
			origin.Connection = "" // The others can go out even if this one is removed.
		}
		card.Title = strings.TrimSuffix(card.Title, "?") + origin.For() + "?"
		r, err := t.service.options.Approvals.Create(approvals.Draft{Kind: postKind, Origin: origin, Card: card})
		if err != nil {
			return "", nil, err
		}
		return origin.WaitText() + "\n" + t.describe(r) + note, presentedPost(r.ID, held.Text), nil
	}
	for _, target := range t.service.viewPost(held).Targets {
		if target.Problem != nil {
			return "", nil, fmt.Errorf("%s cannot take this post: %s", target.Network, target.Problem)
		}
	}
	if ask {
		if err := approve(ctx, Connection{Name: "Social"}, t.scope, card.Title, card.Detail); err != nil {
			return "", nil, err
		}
	}
	id := uuid.NewString()
	if err := t.service.posts.begin(id, t.scope.Origin.Chat, false, held); err != nil {
		return "", nil, err
	}
	// Once begun, it goes on even if this call is stopped.
	text, err := t.service.sendPost(t.service.ctx, id)
	return text + note, presentedPost(id, held.Text), err
}

func presentedPost(id, text string) json.RawMessage {
	meta, _ := json.Marshal(map[string]any{"card": map[string]any{"version": cards.Version, "component": "Post", "text": text, "post": id}})
	return meta
}

// fill puts what the agent wrote into a post.
func (t postTool) fill(ctx context.Context, held heldPost, a postArgs) (heldPost, error) {
	if a.Text != nil {
		held.Text = clean(*a.Text)
	}
	if a.Pictures != nil {
		held.Pictures = nil
		for _, p := range *a.Pictures {
			data, err := load(t.scope.Workspace, p.Path)
			if err != nil {
				return held, err
			}
			picture, err := t.service.keepPicture(ctx, data, p.Path)
			if err != nil {
				return held, err
			}
			picture.Alt = clip(clean(p.Alt), 2000)
			if !slices.ContainsFunc(held.Pictures, func(other heldPicture) bool { return other.Hash == picture.Hash }) {
				held.Pictures = append(held.Pictures, picture)
			}
		}
	}
	list, err := t.posters()
	if err != nil {
		return held, err
	}
	target := func(c Connection, text *string) heldTarget {
		t.service.profile(ctx, c, true)
		return heldTarget{Connection: c.ID, Account: c.Account, On: true, Text: text}
	}
	switch {
	case a.Networks != nil && len(*a.Networks) > 0:
		held.Targets = nil
		for _, network := range *a.Networks {
			i := slices.IndexFunc(list, func(c Connection) bool { return c.ID == network.Connection })
			if i < 0 {
				return held, fmt.Errorf("%q cannot post here", network.Connection)
			}
			if network.Text != nil {
				text := clean(*network.Text)
				network.Text = &text
			}
			held.Targets = append(held.Targets, target(list[i], network.Text))
		}
	case len(held.Targets) == 0:
		for _, c := range list {
			// One that is only read gets a post only if it is named, or if there is no other.
			if _, err := t.service.permit(c, t.scope, false); err == nil && c.Access != ReadOnly || len(list) == 1 {
				held.Targets = append(held.Targets, target(c, nil))
			}
		}
	}
	if len(held.Targets) == 0 {
		return held, errors.New("the user set all networks to only read. Name the ones where they want this post, and they decide with the button")
	}
	return held, nil
}

func (t postTool) revise(ctx context.Context, a postArgs) (string, error) {
	desk := t.service.options.Approvals
	if desk == nil {
		return "", errors.New("there is no such post")
	}
	r, err := desk.Held(a.Revise)
	if err != nil || r.Kind != postKind || r.Chat != t.scope.Origin.Chat {
		return "", errors.Join(errors.New("there is no such post in this chat"), err)
	}
	if r.State != approvals.Waiting {
		return "", errors.New("this post no longer waits, so it cannot be changed. Its state: " + r.State)
	}
	if r.Hash != a.Version {
		return "The user has changed the post since. Nothing was changed. Work from this:\n" + t.describe(r), nil
	}
	var held heldPost
	if err := json.Unmarshal(r.Payload, &held); err != nil {
		return "", err
	}
	if held, err = t.fill(ctx, held, a); err != nil {
		return "", err
	}
	if r, err = t.service.revisePost(ctx, r, a.Version, held); errors.Is(err, approvals.ErrChanged) {
		if now, e := desk.Held(a.Revise); e == nil {
			return "The user has changed the post since. Nothing was changed. Work from this:\n" + t.describe(now), nil
		}
	}
	if err != nil {
		return "", err
	}
	return "The card shows the new version, which waits for the owner.\n" + t.describe(r), nil
}

// describe tells the agent how a waiting post is now.
func (t postTool) describe(r approvals.Request) string {
	post, _ := t.service.WaitingPost(r)
	type network struct {
		Connection string `json:"connection"`
		On         bool   `json:"on"`
		Text       string `json:"text,omitempty"`
		Length     int    `json:"length"`
		Limit      int    `json:"limit"`
		Problem    string `json:"problem,omitempty"`
	}
	about := struct {
		ID       string    `json:"id"`
		Version  string    `json:"version"`
		Text     string    `json:"text"`
		Networks []network `json:"networks"`
	}{ID: post.ID, Version: post.Hash, Text: post.Text}
	for _, target := range post.Targets {
		n := network{Connection: target.Connection, On: target.On, Length: target.Length, Limit: target.Limit}
		if target.Own {
			n.Text = target.Text
		}
		if target.Problem != nil {
			n.Problem = target.Problem.String()
		}
		about.Networks = append(about.Networks, n)
	}
	data, _ := json.Marshal(about)
	return string(data)
}
