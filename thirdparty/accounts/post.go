package accounts

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"

	"github.com/rivo/uniseg"
)

// PostForm says what a post on a network can be.
type PostForm struct {
	Limit int `json:"limit"`
	// Count is how the network counts: "graphemes", "characters", "utf16", or "x" with
	// its weights. LinkLength is what any link counts for, if not its own length.
	Count      string `json:"count"`
	LinkLength int    `json:"linkLength,omitempty"`
	// LinkCard says that the sender makes the preview of a link.
	LinkCard bool        `json:"linkCard,omitempty"`
	Pictures PictureForm `json:"pictures"`
}

type PictureForm struct {
	Max      int  `json:"max"`
	Required bool `json:"required,omitempty"`
	// Bytes and Side bound one prepared picture, and Side is its longest edge in pixels.
	Bytes int `json:"bytes"`
	Side  int `json:"side"`
	// Narrow and Wide are the lowest and highest width/height that the network takes.
	Narrow float64 `json:"narrow,omitempty"`
	Wide   float64 `json:"wide,omitempty"`
	// JPEG says that the network takes nothing else.
	JPEG bool `json:"jpeg,omitempty"`
	// Public says that the network fetches pictures itself from a public address.
	Public bool `json:"public,omitempty"`
}

// Post is what one network gets.
type Post struct {
	// ID stays the same when a post is tried again.
	ID       string    `json:"id"`
	Text     string    `json:"text"`
	Marks    []Mark    `json:"marks"`
	Pictures []Picture `json:"pictures"`
	Link     *LinkCard `json:"link,omitempty"`
}

// Picture is prepared for the network. The program names it by its ID.
type Picture struct {
	ID     string `json:"id"`
	Type   string `json:"type"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Size   int    `json:"size"`
	Alt    string `json:"alt"`
	// Address is public while the post is being sent, for a network that needs one.
	Address string `json:"address,omitempty"`
	Data    []byte `json:"-"`
}

type LinkCard struct {
	URL         string   `json:"url"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Picture     *Picture `json:"picture,omitempty"`
}

// Mark is a part of a text that a network draws in another colour. Start and End count
// UTF-8 bytes.
type Mark struct {
	Kind  string `json:"kind"` // link, mention, tag
	Start int    `json:"start"`
	End   int    `json:"end"`
	Text  string `json:"text"`
}

// Profile is how the account looks on the network. A network that says itself what a
// post can be has Form.
type Profile struct {
	Name    string    `json:"name"`
	Handle  string    `json:"handle"`
	Picture string    `json:"picture,omitempty"` // Address.
	Form    *PostForm `json:"form,omitempty"`
}

// Steps keeps what a service returned while a post is made. Set is on disk when it
// returns.
type Steps interface {
	Get(name string) string
	Set(name, value string) error
}

// Sending is the step before the one request that makes a post public.
const Sending = "sending"

// Poster publishes on one network.
type Poster struct {
	Form    PostForm
	publish func(ctx context.Context, c *Client, p Post, s Steps) (string, error)
	find    func(ctx context.Context, c *Client, p Post, s Steps) (string, bool, error)
}

// Publish makes the post and returns its address. After an error, the step Sending says
// whether the post may be public all the same.
func (p Poster) Publish(ctx context.Context, c *Client, post Post, s Steps) (string, error) {
	return p.publish(ctx, c, post, s)
}

// Find looks for a post that may have gone out. known is false when the network cannot
// tell.
func (p Poster) Find(ctx context.Context, c *Client, post Post, s Steps) (address string, known bool, err error) {
	return p.find(ctx, c, post, s)
}

var (
	links    = regexp.MustCompile(`(?i)\bhttps?://[^\s<>"“”]+`)
	mentions = regexp.MustCompile(`(^|[^\p{L}\p{N}_@./])(@[\p{L}\p{N}_][\p{L}\p{N}_.\-]*(@[\p{L}\p{N}.\-]+)?)`)
	tags     = regexp.MustCompile(`(^|[^\p{L}\p{N}_&/])(#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)`)
)

// Marks finds the links, mentions and tags of a text, in their order.
func Marks(text string) []Mark {
	out := []Mark{}
	inside := func(at int) bool {
		return slices.ContainsFunc(out, func(m Mark) bool { return at >= m.Start && at < m.End })
	}
	for _, at := range links.FindAllStringIndex(text, -1) {
		link := strings.TrimRight(text[at[0]:at[1]], ".,;:!?'’*_~")
		if strings.HasSuffix(link, ")") && strings.Count(link, "(") < strings.Count(link, ")") {
			link = strings.TrimRight(link[:len(link)-1], ".,;:!?'’")
		}
		out = append(out, Mark{"link", at[0], at[0] + len(link), link})
	}
	for _, kind := range []struct {
		name    string
		pattern *regexp.Regexp
	}{{"mention", mentions}, {"tag", tags}} {
		for _, at := range kind.pattern.FindAllStringSubmatchIndex(text, -1) {
			found := strings.TrimRight(text[at[4]:at[5]], ".-")
			if len(found) > 1 && !inside(at[4]) {
				out = append(out, Mark{kind.name, at[4], at[4] + len(found), found})
			}
		}
	}
	slices.SortFunc(out, func(a, b Mark) int { return a.Start - b.Start })
	return out
}

// Length counts a text as the network does.
func (f PostForm) Length(text string) int {
	total := 0
	if f.LinkLength > 0 {
		rest, at := "", 0
		for _, mark := range Marks(text) {
			if mark.Kind == "link" {
				rest += text[at:mark.Start]
				at = mark.End
				total += f.LinkLength
			}
		}
		text = rest + text[at:]
	}
	switch f.Count {
	case "characters":
		return total + len([]rune(text))
	case "utf16":
		return total + len(utf16.Encode([]rune(text)))
	case "x":
		return total + weighted(text)
	}
	return total + uniseg.GraphemeClusterCount(text)
}

// weighted counts as X does: Latin and similar letters are one, everything else two, and
// so is an emoji, however many characters it is made of.
func weighted(text string) int {
	total, state := 0, -1
	for text != "" {
		var cluster string
		cluster, text, _, state = uniseg.FirstGraphemeClusterInString(text, state)
		runes := []rune(cluster)
		if len(runes) > 1 && slices.ContainsFunc(runes, func(r rune) bool { return r >= 0x1F000 || r == 0xFE0F || r == 0x20E3 }) {
			total += 2
			continue
		}
		for _, r := range runes {
			if r <= 4351 || r >= 8192 && r <= 8205 || r >= 8208 && r <= 8223 || r >= 8242 && r <= 8247 {
				total++
			} else {
				total += 2
			}
		}
	}
	return total
}
