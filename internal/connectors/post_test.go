package connectors

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/harness/agent"
	"kami/internal/approvals"
	"kami/internal/cards"
	"kami/plugin"
	"kami/thirdparty/accounts"
)

// plugNetworks adds two networks whose program is written in Go. Each posts with one
// request to its own host.
func plugNetworks(t *testing.T) {
	t.Helper()
	for id, form := range map[string]accounts.PostForm{
		"chirp":  {Limit: 30, Count: "graphemes", LinkCard: true, Pictures: accounts.PictureForm{Max: 4, Bytes: 1e6, Side: 100}},
		"square": {Limit: 500, Count: "characters", Pictures: accounts.PictureForm{Max: 1, Required: true, Bytes: 1e6, Side: 100, Wide: 1, JPEG: true, Public: true}},
	} {
		site := "https://" + id + ".example"
		d := accounts.Description{Kami: 1, ID: id, Name: strings.ToUpper(id[:1]) + id[1:], Publisher: "Kami", About: "x", Hosts: []string{id + ".example"},
			Fields: []accounts.Field{{ID: "token", Label: "Token", Secret: true}}, Post: &form}
		err := accounts.Plug(d.Service(func(ctx context.Context, job accounts.Job, answer func(context.Context, string, json.RawMessage) (any, error)) (json.RawMessage, error) {
			ask := func(in map[string]any) (status int, body string, err error) {
				raw, _ := json.Marshal(in)
				out, err := answer(ctx, "fetch", raw)
				if err != nil {
					return 0, "", err
				}
				raw, _ = json.Marshal(out)
				var said struct {
					Status int
					Body   string
				}
				err = json.Unmarshal(raw, &said)
				return said.Status, said.Body, err
			}
			switch job.Do {
			case "profile":
				return json.RawMessage(`{"name":"Ana Ruiz","handle":"@ana"}`), nil
			case "find":
				_, body, err := ask(map[string]any{"url": site + "/find"})
				return json.RawMessage(body), err
			}
			raw, _ := json.Marshal(job.Input)
			status, body, err := ask(map[string]any{"method": "POST", "url": site + "/posts", "json": json.RawMessage(raw), "publishes": true})
			if err == nil && status >= 400 {
				err = errors.New(id + " said no")
			}
			return json.RawMessage(body), err
		}))
		if err != nil {
			t.Fatal(err)
		}
	}
}

type postFixture struct {
	*deskFixture
	news   chan string
	posts  chan string // What the networks received.
	answer func(w http.ResponseWriter, r *http.Request)
	folder string
}

func newPosts(t *testing.T) *postFixture {
	t.Helper()
	plugNetworks(t)
	f := &postFixture{deskFixture: newDesk(t), news: make(chan string, 10), posts: make(chan string, 10), folder: t.TempDir()}
	f.postNews = func(_ context.Context, chat, _, text string) error { f.news <- chat + ": " + text; return nil }
	f.answer = func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"url":"https://`+r.URL.Host+`/1"}`)
	}
	f.web.set(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Host == "page.example" {
			_, _ = io.WriteString(w, `<title>x</title><meta property="og:title" content="A page"><meta property="og:description" content="About it">`)
			return
		}
		if r.Method == "POST" {
			body, _ := io.ReadAll(r.Body)
			f.posts <- r.URL.Host + " " + string(body)
		}
		f.mu.Lock()
		answer := f.answer
		f.mu.Unlock()
		answer(w, r)
	})
	f.restart(t)
	ask := Ask
	for _, id := range []string{"chirp", "square"} {
		if _, err := f.Add(t.Context(), Input{Service: id, Values: map[string]string{"token": "good"}, Access: &ask}); err != nil {
			t.Fatal(err)
		}
	}
	var picture bytes.Buffer
	if err := errors.Join(png.Encode(&picture, image.NewGray(image.Rect(0, 0, 300, 100))), os.WriteFile(filepath.Join(f.folder, "room.png"), picture.Bytes(), 0o600)); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *postFixture) answers(answer http.HandlerFunc) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answer = answer
}

func (f *postFixture) publish(t *testing.T, args string) (string, error) {
	t.Helper()
	scope := mine("main")
	scope.Workspace = f.folder
	for _, tool := range f.Tools(scope) {
		if tool.Spec().Name == "publish" {
			out, _, err := tool.(agent.PresentedTool).ExecutePresented(t.Context(), json.RawMessage(args))
			return out, err
		}
	}
	t.Fatal("no tool")
	return "", nil
}

// post makes a post on Chirp and presses Post.
func (f *postFixture) post(t *testing.T) string {
	t.Helper()
	if _, err := f.publish(t, `{"text":"Hello","networks":[{"connection":"chirp"}]}`); err != nil {
		t.Fatal(err)
	}
	r := f.waiting(t)
	f.allow(t, r)
	return r.ID
}

func (f *postFixture) state(t *testing.T, id string, want ...string) cards.Post {
	t.Helper()
	post, err := f.Post(id)
	if err != nil || len(post.Targets) != len(want) {
		t.Fatalf("%+v %v", post, err)
	}
	for i, state := range want {
		if post.Targets[i].State != state {
			t.Fatalf("want %v: %+v", want, post.Targets)
		}
	}
	return post
}

func TestAPostGoesOutAsTheOwnerLeavesIt(t *testing.T) {
	f := newPosts(t)
	out, err := f.publish(t, `{"text":"Hello #kami https://page.example/a","pictures":[{"path":"room.png","alt":"A room"}],"networks":[{"connection":"chirp","text":"Short"},{"connection":"square"}]}`)
	if err != nil || !strings.Contains(out, approvals.WaitText) || !strings.Contains(out, "public address") {
		t.Fatalf("%s %v", out, err)
	}
	r := f.waiting(t)
	post := f.state(t, r.ID, "waiting", "waiting")
	first, second := post.Targets[0], post.Targets[1]
	if !first.Own || first.Length != 5 || first.Problem != nil || first.Pictures[0].Width != 100 || first.Name != "Ana Ruiz" ||
		second.Problem == nil || second.Pictures[0].Width != second.Pictures[0].Height || second.Parts[1] != (cards.PostPart{Text: "#kami", Kind: "tag"}) {
		t.Fatalf("%+v", post.Targets)
	}
	f.SetPublic("https://kami.example" + plugin.AuthorizationCallbackPath + "ana")
	edit := cards.PostEdit{Hash: "old", Text: "Edited"}
	edit.Pictures = append(edit.Pictures, struct {
		Hash string `json:"hash"`
		Alt  string `json:"alt"`
	}{post.Pictures[0].Hash, "An empty room"})
	if now, err := f.EditPost(t.Context(), r.ID, edit); !errors.Is(err, errOld) || now.Hash != r.Hash {
		t.Fatal(now, err)
	}
	edit.Hash = r.Hash
	next, err := f.EditPost(t.Context(), r.ID, edit)
	if err != nil || next.Hash == r.Hash || next.Text != "Edited" || next.Targets[1].Problem != nil {
		t.Fatalf("%+v %v", next, err)
	}
	// Kami works from an old version, and hears so.
	if out, err := f.publish(t, `{"revise":"`+r.ID+`","version":"`+r.Hash+`","text":"Mine"}`); err != nil || !strings.Contains(out, "Edited") || !strings.Contains(out, "Nothing was changed") {
		t.Fatal(out, err)
	}
	// What the owner saw is not what waits any more.
	if _, err := f.approvals.Answer(r.ID, r.Hash, true); !errors.Is(err, approvals.ErrChanged) {
		t.Fatal(err)
	}
	f.answers(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"url":"https://`+r.URL.Host+`/1"}`)
	})
	f.allow(t, f.waiting(t))
	done := f.reported(t, approvals.Done)
	if !strings.Contains(done.Outcome, "https://chirp.example/1") || !strings.Contains(done.Outcome, "https://square.example/1") {
		t.Fatal(done.Outcome)
	}
	for range 2 {
		sent := <-f.posts
		if !strings.Contains(sent, `"alt":"An empty room"`) || strings.HasPrefix(sent, "square") != strings.Contains(sent, "https://kami.example/v1/public/posts/ana/") ||
			strings.Contains(sent, `"text":"Edited"`) != strings.HasPrefix(sent, "square") {
			t.Fatal(sent)
		}
	}
	if len(f.lent) != 0 {
		t.Fatal("a picture is still public")
	}
	f.state(t, r.ID, "posted", "posted")
	if open, err := f.OpenPosts("main"); err != nil || len(open) != 0 {
		t.Fatal(open, err)
	}
}

func TestALinkGetsItsPreview(t *testing.T) {
	f := newPosts(t)
	if _, err := f.publish(t, `{"text":"https://page.example/a","networks":[{"connection":"chirp"}]}`); err != nil {
		t.Fatal(err)
	}
	r := f.waiting(t)
	if link := f.state(t, r.ID, "waiting").Targets[0].Link; link == nil || link.Title != "A page" || link.Description != "About it" {
		t.Fatalf("%+v", link)
	}
}

func TestWhatDidNotGoOutCanBeTriedAgain(t *testing.T) {
	f := newPosts(t)
	f.answers(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(422); _, _ = io.WriteString(w, "{}") })
	id := f.post(t)
	if r := f.reported(t, approvals.Failed); !strings.Contains(r.Outcome, "chirp said no") {
		t.Fatal(r.Outcome)
	}
	if open, err := f.OpenPosts("main"); err != nil || len(open) != 1 {
		t.Fatal(open, err)
	}
	f.answers(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"url":"https://chirp.example/2"}`)
	})
	if err := f.SettlePost(id, "chirp", "retry"); err != nil {
		t.Fatal(err)
	}
	select {
	case news := <-f.news:
		if !strings.HasPrefix(news, "main: ") || !strings.Contains(news, "https://chirp.example/2") {
			t.Fatal(news)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no news")
	}
	f.state(t, id, "posted")
	if len(f.posts) != 2 {
		t.Fatal("posted", len(f.posts), "times")
	}
	// A second tap does nothing.
	if err := f.SettlePost(id, "chirp", "retry"); err != nil {
		t.Fatal(err)
	}
	f.state(t, id, "posted")
}

func TestALostAnswerIsLookedUp(t *testing.T) {
	for name, c := range map[string]struct{ found, state, request string }{
		"there":     {`{"url":"https://chirp.example/3"}`, "posted", approvals.Done},
		"not there": {`{"url":""}`, "failed", approvals.Failed},
		"unknown":   {`null`, "unclear", approvals.Unclear},
	} {
		t.Run(name, func(t *testing.T) {
			f := newPosts(t)
			f.answers(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "POST" {
					w.WriteHeader(cut)
				}
				_, _ = io.WriteString(w, c.found)
			})
			id := f.post(t)
			f.reported(t, c.request)
			f.state(t, id, c.state)
			if c.state == "unclear" {
				if err := f.SettlePost(id, "chirp", "posted"); err != nil {
					t.Fatal(err)
				}
				f.state(t, id, "posted")
			}
		})
	}
}

func TestAPostGoesOnAfterARestartWithoutPostingTwice(t *testing.T) {
	f := newPosts(t)
	stop := make(chan struct{})
	f.answers(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			close(stop)
			<-r.Context().Done()
			w.WriteHeader(cut)
			return
		}
		_, _ = io.WriteString(w, `{"url":"https://chirp.example/4"}`)
	})
	id := f.post(t)
	<-stop
	// The Host waits a moment for what is being done, and then stops it.
	soon, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if err := f.approvals.Close(soon); err != nil {
		t.Fatal(err)
	}
	f.restart(t)
	if r := f.reported(t, approvals.Done); !strings.Contains(r.Outcome, "https://chirp.example/4") {
		t.Fatal(r.Outcome)
	}
	f.state(t, id, "posted")
	if len(f.posts) != 1 {
		t.Fatal("posted", len(f.posts), "times")
	}
}

func TestInstallingAndUninstallingAPlugin(t *testing.T) {
	f := newPosts(t)
	call := func(method, path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		f.Handler().ServeHTTP(w, httptest.NewRequest(method, Path+path, nil))
		return w
	}
	if w := call("DELETE", "/plugins/chirp"); w.Code != 204 {
		t.Fatal(w.Code, w.Body)
	}
	installed, err := f.installed()
	if list, e := f.List(); err != nil || e != nil || installed["chirp"] || !installed["square"] || len(list) != 2 {
		t.Fatal(installed, list, err, e)
	}
	if w := call("PUT", "/plugins/chirp"); w.Code != 204 {
		t.Fatal(w.Code, w.Body)
	}
	if installed, _ = f.installed(); !installed["chirp"] {
		t.Fatal("not installed")
	}
	if w := call("PUT", "/plugins/todoist"); w.Code != 404 {
		t.Fatal("a built-in service is no plugin", w.Code)
	}
}

func TestASignInThatEndsIsAnnouncedOnce(t *testing.T) {
	f := newFixture(t)
	news := []string{}
	f.options.PostNews = func(_ context.Context, chat, id, text string) error {
		news = append(news, chat+" "+id+" "+text)
		return nil
	}
	d := accounts.Description{Kami: 1, ID: "monthly", Name: "Monthly", Publisher: "Kami", About: "x", Hosts: []string{"monthly.example"},
		Fields: []accounts.Field{{ID: "token", Label: "Token", Secret: true}}, Session: &accounts.SessionForm{Access: "access_token", Seconds: 100}}
	if err := accounts.Plug(d.Service(nil)); err != nil {
		t.Fatal(err)
	}
	c := Connection{ID: "monthly", Service: "monthly", Method: Token, Name: "Monthly", Access: Ask}
	if err := f.store.add(c); err != nil {
		t.Fatal(err)
	}
	for days, want := range map[int]int{30: 0, 9: 1, -1: 0} {
		news = nil
		grant := accounts.Grant{Access: "token", Expires: time.Now().Add(time.Duration(days) * 24 * time.Hour)}
		if err := f.keepSession(t.Context(), c.ID, &grant); err != nil {
			t.Fatal(err)
		}
		if err := f.warnOfEnd(); err != nil || len(news) != want {
			t.Errorf("%d days left: %q %v", days, news, err)
		}
	}
}
