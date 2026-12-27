package connectors

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"kami/plugin"
	"kami/thirdparty/accounts"
)

// Some networks fetch pictures themselves. Kami lends such a picture an address, for as
// long as the post is being sent: its own public one, or a temporary one of the owner's
// Dropbox.

// PublicPath is where the Controller serves lent pictures, by account and token.
const PublicPath = "/v1/public/posts/"

type lentPicture struct {
	id, kind string
	until    time.Time
}

// SetPublic keeps the address under which the owner reaches Kami, if it is public. header
// is plugin.AuthorizationCallbackHeader, which the Controller has checked.
func (s *Service) SetPublic(header string) {
	base, account, found := strings.Cut(strings.TrimSuffix(header, "/"), plugin.AuthorizationCallbackPath)
	u, err := url.Parse(base)
	private := err == nil && (strings.HasSuffix(u.Hostname(), ".ts.net") || strings.HasSuffix(u.Hostname(), ".local"))
	if !found || err != nil || private || net.ParseIP(u.Hostname()) != nil || u.Scheme != "https" || !strings.Contains(u.Hostname(), ".") || u.Port() != "" && u.Port() != "443" {
		return
	}
	address := base + PublicPath + account + "/"
	s.mu.Lock()
	changed := s.publicBase != address
	s.publicBase = address
	s.mu.Unlock()
	if changed {
		if _, err := s.posts.db.Exec("INSERT OR REPLACE INTO links(url,data,read) VALUES('public',?,?)", address, int64(1)<<62); err != nil {
			s.options.Log.Error("save the public address", "error", err)
		}
	}
}

func (s *Service) dropbox() (Connection, bool) {
	list, err := s.store.connections()
	if err != nil {
		return Connection{}, false
	}
	for _, c := range list {
		if c.Service == "dropbox" && c.Method == App && c.Access != ReadOnly && c.Error == "" {
			return c, true
		}
	}
	return Connection{}, false
}

func (s *Service) canPublishPictures() bool {
	s.mu.Lock()
	base := s.publicBase
	s.mu.Unlock()
	if base != "" {
		return true
	}
	_, ok := s.dropbox()
	return ok
}

// publish lends a prepared picture a public address. Call end when it was fetched.
func (s *Service) publish(ctx context.Context, p accounts.Picture) (address string, end func(), err error) {
	s.mu.Lock()
	base := s.publicBase
	if base != "" {
		token := strings.ToLower(rand.Text())
		s.lent[token] = lentPicture{p.ID, p.Type, time.Now().Add(time.Hour)}
		s.mu.Unlock()
		return base + token, func() { s.mu.Lock(); delete(s.lent, token); s.mu.Unlock() }, nil
	}
	s.mu.Unlock()
	c, ok := s.dropbox()
	if !ok {
		return "", nil, errors.New("this network needs a public address for pictures")
	}
	client, err := s.client(c)
	if err != nil {
		return "", nil, err
	}
	name := "/Kami/posting/" + strings.ToLower(rand.Text()) + "." + strings.TrimPrefix(p.Type, "image/")
	about, _ := json.Marshal(map[string]any{"path": name, "mode": "add", "mute": true})
	call := func(ctx context.Context, address string, header http.Header, body []byte, out any) error {
		answer, err := client.Do(ctx, accounts.Request{Method: "POST", URL: address, Header: header, Body: body})
		if err == nil && answer.Status >= 300 {
			err = &accounts.Error{Service: "Dropbox", Status: answer.Status}
		}
		if err == nil && out != nil {
			err = json.Unmarshal(answer.Body, out)
		}
		return err
	}
	if err := call(ctx, "https://content.dropboxapi.com/2/files/upload", http.Header{"Content-Type": {"application/octet-stream"}, "Dropbox-Api-Arg": {string(about)}}, p.Data, nil); err != nil {
		return "", nil, err
	}
	path, _ := json.Marshal(map[string]string{"path": name})
	end = func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		if err := call(ctx, "https://api.dropboxapi.com/2/files/delete_v2", nil, path, nil); err != nil {
			s.options.Log.Warn("delete a picture from Dropbox after posting", "error", err)
		}
	}
	var link struct {
		Link string `json:"link"`
	}
	if err := call(ctx, "https://api.dropboxapi.com/2/files/get_temporary_link", nil, path, &link); err != nil {
		end()
		return "", nil, err
	}
	return link.Link, end, nil
}

// lentPicture serves a picture to a network that fetches it.
func (s *Service) servePublic(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	lent, ok := s.lent[r.PathValue("token")]
	s.mu.Unlock()
	if !ok || time.Now().After(lent.until) {
		http.NotFound(w, r)
		return
	}
	data, err := os.ReadFile(s.postFile("prepared", lent.id))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", lent.kind)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}
