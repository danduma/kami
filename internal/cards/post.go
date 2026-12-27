package cards

import (
	"fmt"
	"strings"
)

// Post is a post for social networks, as the Host has it: waiting for the owner, being
// sent, or with a network that still needs them. No tool can make one.
type Post struct {
	ID string `json:"id"`
	// Hash is that of the waiting request. A post that was sent has none.
	Hash     string        `json:"hash,omitempty"`
	State    string        `json:"state"` // waiting, posting, finished
	Reason   string        `json:"reason,omitempty"`
	Text     string        `json:"text"`
	Pictures []PostPicture `json:"pictures"`
	Targets  []PostTarget  `json:"targets"`
}

type PostPicture struct {
	Hash   string `json:"hash"`
	Name   string `json:"name"`
	Alt    string `json:"alt"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// PostTarget is one network of a post.
type PostTarget struct {
	Connection string `json:"connection"`
	Service    string `json:"service"`
	Network    string `json:"network"`
	Name       string `json:"name"`
	Handle     string `json:"handle"`
	Avatar     bool   `json:"avatar"`
	On         bool   `json:"on"`
	Own        bool   `json:"own"` // It has a text of its own.
	Text       string `json:"text"`
	// Parts are Text in pieces, with its links, mentions and tags.
	Parts  []PostPart `json:"parts"`
	Length int        `json:"length"`
	Limit  int        `json:"limit"`
	// Problem is what keeps it from being posted, or what went wrong.
	Problem *PostProblem `json:"problem,omitempty"`
	// Link is the preview that Kami makes for the first link.
	Link     *PostLink      `json:"link,omitempty"`
	Pictures []PostPrepared `json:"pictures"`
	State    string         `json:"state"` // waiting, pending, posting, posted, failed, unclear, left
	URL      string         `json:"url,omitempty"`
}

// PostProblem is a text that the apps translate, with {names} for its values. What a
// network said stays as it is.
type PostProblem struct {
	Text   string         `json:"text"`
	Values map[string]any `json:"values,omitempty"`
}

func (p PostProblem) String() string {
	text := p.Text
	for name, value := range p.Values {
		text = strings.ReplaceAll(text, "{"+name+"}", fmt.Sprint(value))
	}
	return text
}

type PostPart struct {
	Text string `json:"text"`
	Kind string `json:"kind,omitempty"` // link, mention, tag
}

type PostLink struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Picture     string `json:"picture,omitempty"` // ID of the prepared picture.
}

// PostPrepared is a picture as the network gets it.
type PostPrepared struct {
	ID     string `json:"id"`
	Alt    string `json:"alt"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// PostEdit is what the owner can change in a waiting post.
type PostEdit struct {
	Hash     string `json:"hash"`
	Text     string `json:"text"`
	Pictures []struct {
		Hash string `json:"hash"`
		Alt  string `json:"alt"`
	} `json:"pictures"`
	Targets []struct {
		Connection string  `json:"connection"`
		On         bool    `json:"on"`
		Text       *string `json:"text"` // null for the shared text.
	} `json:"targets"`
}
