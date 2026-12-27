package connectors

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/html"
	"kami/harness/clock"
	"kami/internal/publicnet"
	"kami/thirdparty/accounts"
)

// linkPage is what a page says about itself.
type linkPage struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Picture     string `json:"picture,omitempty"` // Hash of a kept picture.
}

// web reads pages and pictures from the public Internet, and nothing at home.
func (s *Service) web() *http.Client {
	transport := s.options.Web
	if transport == nil {
		transport = &http.Transport{TLSHandshakeTimeout: 10 * time.Second, DialContext: func(ctx context.Context, _, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, err
			}
			return publicnet.DialHTTP(ctx, host, port, nil, nil)
		}}
	}
	return &http.Client{Transport: transport, Timeout: 10 * time.Second}
}

func (s *Service) download(ctx context.Context, address string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; Kami; link preview)")
	res, err := s.web().Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, &accounts.Error{Service: req.URL.Host, Status: res.StatusCode}
	}
	return io.ReadAll(io.LimitReader(res.Body, limit))
}

func firstLink(text string) string {
	for _, mark := range accounts.Marks(text) {
		if mark.Kind == "link" {
			return mark.Text
		}
	}
	return ""
}

func (s *Service) savedLink(address string) (linkPage, bool) {
	var raw string
	var page linkPage
	ok := s.posts.db.QueryRow("SELECT data FROM links WHERE url=?", address).Scan(&raw) == nil && json.Unmarshal([]byte(raw), &page) == nil
	return page, ok
}

// linkCard is the preview of the first link, for a network where the sender makes it.
func (s *Service) linkCard(form accounts.PostForm, held heldPost, text string) *accounts.LinkCard {
	address := firstLink(text)
	if !form.LinkCard || address == "" || len(held.Pictures) > 0 {
		return nil
	}
	page, ok := s.savedLink(address)
	if !ok {
		return nil
	}
	card := &accounts.LinkCard{URL: address, Title: page.Title, Description: page.Description}
	if page.Picture != "" {
		small := form.Pictures
		small.Bytes, small.JPEG = min(small.Bytes, 950_000), true
		if p, err := s.prepare(page.Picture, small); err == nil {
			card.Picture = &accounts.Picture{ID: p.ID, Type: p.Type, Width: p.Width, Height: p.Height, Size: p.Size}
		}
	}
	return card
}

// readLinks reads the pages that the texts of a post link to, where a preview is needed
// and none was read before.
func (s *Service) readLinks(ctx context.Context, held heldPost) {
	if len(held.Pictures) > 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	var work sync.WaitGroup
	seen := map[string]bool{}
	for _, t := range held.Targets {
		c, err := s.store.connection(t.Connection)
		if err != nil {
			continue
		}
		service, ok := poster(c)
		address := firstLink(held.text(t))
		if !ok || !service.Poster.Form.LinkCard || address == "" || seen[address] {
			continue
		}
		seen[address] = true
		if _, known := s.savedLink(address); known {
			continue
		}
		work.Go(func() {
			page, err := s.readPage(ctx, address)
			if err != nil { // The post still works, with a plain card.
				u, _ := url.Parse(address)
				page = linkPage{Title: u.Host}
			}
			data, _ := json.Marshal(page)
			if _, err := s.posts.db.Exec("INSERT OR REPLACE INTO links(url,data,read) VALUES(?,?,?)", address, string(data), clock.Now().UnixMilli()); err != nil {
				s.options.Log.Error("save the preview of a link", "error", err)
			}
		})
	}
	work.Wait()
}

func (s *Service) readPage(ctx context.Context, address string) (linkPage, error) {
	data, err := s.download(ctx, address, 2<<20)
	if err != nil {
		return linkPage{}, err
	}
	base, err := url.Parse(address)
	if err != nil {
		return linkPage{}, err
	}
	said, title := map[string]string{}, ""
	tokens := html.NewTokenizer(strings.NewReader(string(data)))
	for kind := tokens.Next(); kind != html.ErrorToken; kind = tokens.Next() {
		token := tokens.Token()
		if token.Data == "title" && kind == html.StartTagToken && title == "" && tokens.Next() == html.TextToken {
			title = tokens.Token().Data
		}
		if token.Data != "meta" {
			continue
		}
		name, content := "", ""
		for _, a := range token.Attr {
			switch a.Key {
			case "property", "name":
				name = strings.ToLower(a.Val)
			case "content":
				content = a.Val
			}
		}
		if said[name] == "" {
			said[name] = content
		}
	}
	first := func(names ...string) string {
		for _, name := range names {
			if text := strings.Join(strings.Fields(said[name]), " "); text != "" {
				return text
			}
		}
		return ""
	}
	said["title"] = title
	said["host"] = base.Host
	page := linkPage{Title: clip(first("og:title", "twitter:title", "title", "host"), 300), Description: clip(first("og:description", "twitter:description", "description"), 600)}
	if picture := first("og:image", "twitter:image"); picture != "" {
		if u, err := base.Parse(picture); err == nil {
			if data, err := s.download(ctx, u.String(), 10<<20); err == nil {
				if kept, err := s.keepPicture(ctx, data, "link"); err == nil {
					page.Picture = kept.Hash
				}
			}
		}
	}
	return page, nil
}
