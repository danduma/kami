package connectors

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"kami/internal/accountplugins"
	"kami/thirdparty/accounts"
)

// A plugin of the owner is published as a request to put it into the reviewed catalogue.
// The request comes from the owner's own GitHub account when Kami is connected with one,
// and otherwise the owner sends it with the file that they get here.

const (
	catalogue   = "danduma/kami-plugins"
	catalogueIn = "community/"
	githubAPI   = "https://api.github.com"
)

// PublicationView is what the owner looks at before they press.
type PublicationView struct {
	accountplugins.Publication
	// Account is the GitHub account that would make the request.
	Account string `json:"account,omitempty"`
	// Page is where the owner makes the request without one.
	Page string `json:"page"`
}

func (s *Service) Publication(ctx context.Context, id, publisher string) (PublicationView, error) {
	if s.options.Publication == nil {
		return PublicationView{}, ErrNotFound
	}
	private, err := s.private()
	if err != nil {
		return PublicationView{}, err
	}
	p, err := s.options.Publication(ctx, id, publisher, private)
	if errors.Is(err, accountplugins.ErrNone) {
		return PublicationView{}, ErrNotFound
	}
	if err != nil {
		return PublicationView{}, fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	view := PublicationView{Publication: p, Page: "https://github.com/" + catalogue + "/issues/new?" + url.Values{
		"title": {requestTitle(p)}, "body": {p.About + "\n\nThe plugin is in the attached file " + archiveName(p) + "."},
	}.Encode()}
	if github, found, err := s.publishes(); err != nil {
		return view, err
	} else if found {
		view.Account = github.Account
		if view.Account == "" {
			view.Account = github.Name
		}
	}
	return view, nil
}

// private collects what the owner's connections say about them, to look for it in a plugin.
func (s *Service) private() ([]accountplugins.Private, error) {
	list, err := s.store.connections()
	if err != nil {
		return nil, err
	}
	out := []accountplugins.Private{}
	for _, c := range list {
		out = append(out, accountplugins.Private{Value: strings.TrimPrefix(c.Account, "@")})
		service, found := accounts.Find(c.Service)
		if !found || c.Method == SignIn {
			continue
		}
		values, err := s.values(c, service)
		if err != nil {
			return nil, err
		}
		for _, field := range service.Fields {
			if value := values[field.ID]; value != field.Default {
				out = append(out, accountplugins.Private{Secret: field.Secret, Value: value})
			}
		}
	}
	return out, nil
}

// publishes finds the GitHub account that Kami may change things with.
func (s *Service) publishes() (Connection, bool, error) {
	list, err := s.List()
	i := slices.IndexFunc(list, func(c Connection) bool {
		return c.Service == "github" && c.Method == Token && c.Access != ReadOnly && c.Status == Connected
	})
	if err != nil || i < 0 {
		return Connection{}, false, err
	}
	return list[i], true, nil
}

func requestTitle(p accountplugins.Publication) string {
	return "Plugin " + p.Name + " " + p.Version
}

func archiveName(p accountplugins.Publication) string { return p.ID + "-" + p.Version + ".zip" }

func archive(p accountplugins.Publication) ([]byte, error) {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for _, file := range p.Files {
		w, err := z.Create(p.ID + "/" + file.Name)
		if err == nil {
			_, err = w.Write(file.Data)
		}
		if err != nil {
			return nil, err
		}
	}
	err := z.Close()
	return out.Bytes(), err
}

// Publish makes the request from the owner's GitHub account and returns its address.
// digest is that of the files which the owner has seen.
func (s *Service) Publish(ctx context.Context, id, publisher, digest string) (string, error) {
	p, err := s.Publication(ctx, id, publisher)
	if err != nil {
		return "", err
	}
	if p.Digest != digest {
		return "", fmt.Errorf("%w: the plugin has changed meanwhile, so look at it again", ErrInvalid)
	}
	if p.Publisher == "" {
		return "", fmt.Errorf("%w: enter the name to publish under", ErrInvalid)
	}
	github, found, err := s.publishes()
	if err != nil {
		return "", err
	}
	if !found {
		return "", fmt.Errorf("%w: connect GitHub first, or send the file yourself", ErrInvalid)
	}
	client, err := s.client(github)
	if err != nil {
		return "", err
	}
	defer client.Close()
	address, err := (&pullRequest{ctx, client}).make(p.Publication)
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	return address, nil
}

type pullRequest struct {
	ctx    context.Context
	client *accounts.Client
}

// refused is an answer of GitHub other than the wanted one.
type refused struct {
	status  int
	message string
}

func (r refused) Error() string {
	if r.status == 401 || r.status == 403 || r.status == 404 {
		return "GitHub does not allow this with the token that Kami has. It needs a classic token with the scope public_repo, or you send the file yourself"
	}
	return "GitHub did not take the request: " + r.message
}

func (g *pullRequest) call(method, path string, in, out any) error {
	request := accounts.Request{Method: method, URL: githubAPI + path}
	if in != nil {
		var err error
		if request.Body, err = json.Marshal(in); err != nil {
			return err
		}
		request.Header = http.Header{"Content-Type": {"application/json"}}
	}
	answer, err := g.client.Do(g.ctx, request)
	if err != nil {
		return err
	}
	if answer.Status < 200 || answer.Status > 299 {
		var said struct {
			Message string `json:"message"`
		}
		_ = json.Unmarshal(answer.Body, &said)
		return refused{answer.Status, said.Message}
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(answer.Body, out)
}

func is(err error, status int) bool {
	var r refused
	return errors.As(err, &r) && r.status == status
}

type repository struct {
	Name          string `json:"full_name"`
	DefaultBranch string `json:"default_branch"`
	Permissions   struct {
		Push bool `json:"push"`
	} `json:"permissions"`
}

type object struct {
	SHA    string               `json:"sha"`
	Object struct{ SHA string } `json:"object"`
	Tree   struct{ SHA string } `json:"tree"`
}

func (g *pullRequest) make(p accountplugins.Publication) (string, error) {
	var who struct {
		Login string `json:"login"`
		ID    int64  `json:"id"`
	}
	if err := g.call("GET", "/user", nil, &who); err != nil {
		return "", err
	}
	var original repository
	if err := g.call("GET", "/repos/"+catalogue, nil, &original); err != nil {
		return "", err
	}
	target := original
	if !original.Permissions.Push {
		var err error
		if target, err = g.fork(original); err != nil {
			return "", err
		}
	}
	repo := "/repos/" + target.Name
	var head, base object
	if err := g.call("GET", repo+"/git/ref/heads/"+target.DefaultBranch, nil, &head); err != nil {
		return "", err
	}
	if err := g.call("GET", repo+"/git/commits/"+head.Object.SHA, nil, &base); err != nil {
		return "", err
	}

	folder := catalogueIn + p.ID + "/"
	entries := []map[string]any{}
	kept := map[string]bool{}
	for _, file := range p.Files {
		var blob object
		if err := g.call("POST", repo+"/git/blobs", map[string]string{"content": base64.StdEncoding.EncodeToString(file.Data), "encoding": "base64"}, &blob); err != nil {
			return "", err
		}
		kept[folder+file.Name] = true
		entries = append(entries, map[string]any{"path": folder + file.Name, "mode": "100644", "type": "blob", "sha": blob.SHA})
	}
	// Files that an earlier version had and this one has not.
	var before struct {
		Tree []struct{ Path, Type string }
	}
	if err := g.call("GET", repo+"/git/trees/"+base.Tree.SHA+"?recursive=1", nil, &before); err != nil {
		return "", err
	}
	for _, entry := range before.Tree {
		if entry.Type == "blob" && strings.HasPrefix(entry.Path, folder) && !kept[entry.Path] {
			entries = append(entries, map[string]any{"path": entry.Path, "mode": "100644", "type": "blob", "sha": nil})
		}
	}
	var tree, commit object
	if err := g.call("POST", repo+"/git/trees", map[string]any{"base_tree": base.Tree.SHA, "tree": entries}, &tree); err != nil {
		return "", err
	}
	// Without an author GitHub would write the owner's email address into the commit.
	author := map[string]string{"name": who.Login, "email": fmt.Sprintf("%d+%s@users.noreply.github.com", who.ID, who.Login)}
	if err := g.call("POST", repo+"/git/commits", map[string]any{"message": "feat(" + p.ID + "): " + requestTitle(p), "tree": tree.SHA, "parents": []string{head.Object.SHA}, "author": author, "committer": author}, &commit); err != nil {
		return "", err
	}
	// Publishing again before the review changes the request that is there.
	branch := "plugin/" + p.ID
	err := g.call("POST", repo+"/git/refs", map[string]string{"ref": "refs/heads/" + branch, "sha": commit.SHA}, nil)
	if is(err, 422) {
		err = g.call("PATCH", repo+"/git/refs/heads/"+branch, map[string]any{"sha": commit.SHA, "force": true}, nil)
	}
	if err != nil {
		return "", err
	}

	owner, _, _ := strings.Cut(target.Name, "/")
	var request struct {
		URL string `json:"html_url"`
	}
	text := p.About + "\n\nPublished by " + p.Publisher + ", made with Kami."
	err = g.call("POST", "/repos/"+catalogue+"/pulls", map[string]string{"title": requestTitle(p), "body": text, "head": owner + ":" + branch, "base": original.DefaultBranch}, &request)
	if !is(err, 422) {
		return request.URL, err
	}
	var open []struct {
		URL    string `json:"html_url"`
		Number int    `json:"number"`
	}
	if e := g.call("GET", "/repos/"+catalogue+"/pulls?state=open&head="+url.QueryEscape(owner+":"+branch), nil, &open); e != nil || len(open) == 0 {
		return "", err
	}
	return open[0].URL, g.call("PATCH", fmt.Sprintf("/repos/%s/pulls/%d", catalogue, open[0].Number), map[string]string{"title": requestTitle(p), "body": text}, nil)
}

// fork gives the owner's own copy of the catalogue, as new as the original.
func (g *pullRequest) fork(original repository) (repository, error) {
	var mine repository
	if err := g.call("POST", "/repos/"+catalogue+"/forks", map[string]bool{"default_branch_only": true}, &mine); err != nil {
		return mine, err
	}
	// GitHub makes a new one in the background.
	for try := 0; ; try++ {
		err := g.call("POST", "/repos/"+mine.Name+"/merge-upstream", map[string]string{"branch": original.DefaultBranch}, nil)
		if err == nil || try == 10 || !is(err, 404) && !is(err, 409) && !is(err, 422) {
			mine.DefaultBranch = original.DefaultBranch
			return mine, err
		}
		select {
		case <-g.ctx.Done():
			return mine, g.ctx.Err()
		case <-time.After(forkPause):
		}
	}
}

// forkPause is the pause between looks at a new fork. Tests shorten it.
var forkPause = 2 * time.Second

func (s *Service) handlePublishing(mux *http.ServeMux) {
	path := Path + "/plugins/{id}/publication"
	mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
		view, err := s.Publication(r.Context(), r.PathValue("id"), r.URL.Query().Get("publisher"))
		respond(w, 200, view, err)
	})
	mux.HandleFunc("POST "+path, func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Publisher string `json:"publisher"`
			Digest    string `json:"digest"`
		}
		if decode(w, r, &in) {
			address, err := s.Publish(r.Context(), r.PathValue("id"), in.Publisher, in.Digest)
			respond(w, 201, map[string]string{"url": address}, err)
		}
	})
	mux.HandleFunc("GET "+path+"/file", func(w http.ResponseWriter, r *http.Request) {
		view, err := s.Publication(r.Context(), r.PathValue("id"), r.URL.Query().Get("publisher"))
		var data []byte
		if err == nil {
			data, err = archive(view.Publication)
		}
		if err != nil {
			respond(w, 0, nil, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="`+archiveName(view.Publication)+`"`)
		_, _ = w.Write(data)
	})
}
