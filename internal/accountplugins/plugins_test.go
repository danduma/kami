package accountplugins

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	accountfiles "kami/extensions/accounts"
	"kami/internal/testsupport/clifixture"
	"kami/thirdparty/accounts"
)

// network stands for all social networks. It answers as their documentation says and
// keeps what changed something.
type network struct {
	mu    sync.Mutex
	sent  []string
	lost  bool // The answer to the publishing request gets lost.
	pages map[string]string
}

func (n *network) RoundTrip(r *http.Request) (*http.Response, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	body := ""
	if r.Body != nil {
		data, _ := io.ReadAll(r.Body)
		body = string(data)
	}
	if kind, parameters, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); kind == "multipart/form-data" {
		form, _ := multipart.NewReader(strings.NewReader(body), parameters["boundary"]).ReadForm(1 << 20)
		body = ""
		for _, name := range []string{"published", "alt_text_custom", "description", "media_category"} {
			if form.Value[name] != nil {
				body += name + "=" + form.Value[name][0] + " "
			}
		}
		for name, files := range form.File {
			body += name + "=" + files[0].Header.Get("Content-Type")
		}
	}
	query := r.URL.Query()
	signed := r.Header.Get("Authorization")
	if token := query.Get("access_token"); token != "" {
		signed = "query " + token
	}
	query.Del("access_token")
	key := r.Method + " " + r.URL.Host + r.URL.Path
	if r.Method != "GET" {
		n.sent = append(n.sent, strings.TrimSpace(key+" "+query.Encode()+" "+body))
	}
	w := httptest.NewRecorder()
	page, found := n.pages[key]
	switch {
	case !strings.Contains(key, "createSession") && !strings.HasPrefix(signed, "Bearer key") && signed != "query key":
		w.WriteHeader(401)
	case !found:
		w.WriteHeader(404)
		page = `{"error":{"message":"nothing at ` + key + `"}}`
	case strings.HasPrefix(page, "id:"):
		w.Header().Set("X-Restli-Id", page[3:])
		w.WriteHeader(201)
		page = ""
	}
	_, _ = io.WriteString(w, page)
	if n.lost && (strings.HasSuffix(key, "createRecord") || strings.HasSuffix(key, "/statuses") || strings.HasSuffix(key, "publish")) && r.Method == "POST" {
		return nil, fmt.Errorf("connection lost")
	}
	res := w.Result()
	res.Request = r
	return res, nil
}

type steps map[string]string

func (s steps) Get(name string) string       { return s[name] }
func (s steps) Set(name, value string) error { s[name] = value; return nil }

func load(t *testing.T) {
	t.Helper()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	if _, err := Load(Options{Shipped: accountfiles.Files, Folder: t.TempDir(), Node: node, Programs: clifixture.Unconfined{}}); err != nil {
		t.Fatal(err)
	}
}

func connect(t *testing.T, id string, transport http.RoundTripper, values map[string]string) *accounts.Client {
	t.Helper()
	service, found := accounts.Find(id)
	if !found {
		t.Fatal(id + " is missing")
	}
	return &accounts.Client{Service: service, Values: values, Transport: transport, Wait: func(context.Context, time.Duration) error { return nil },
		Token: func(context.Context, string) (string, error) { return "key", nil }}
}

const image = "image/jpeg"

var networks = map[string]struct {
	values  map[string]string
	pages   map[string]string
	profile accounts.Profile
	source  string // One that is listed.
	items   string
	address string
	sent    []string
	found   string // What Find says after the answer was lost: the address, or "unknown".
}{
	"bluesky": {
		values: map[string]string{"handle": "ana.example", "password": "secret", "site": "bsky.social"},
		pages: map[string]string{
			"GET bsky.social/xrpc/com.atproto.server.getSession":           `{"did":"did:plc:ana","handle":"ana.example"}`,
			"GET bsky.social/xrpc/app.bsky.actor.getProfile":               `{"handle":"ana.example","displayName":"Ana Ruiz","avatar":"https://cdn.example/ana.jpg"}`,
			"GET bsky.social/xrpc/com.atproto.identity.resolveHandle":      `{"did":"did:plc:bo"}`,
			"GET bsky.social/xrpc/app.bsky.notification.listNotifications": `{"notifications":[{"uri":"at://did:plc:bo/app.bsky.feed.post/3k","cid":"c1","reason":"reply","author":{"handle":"bo.example","displayName":"Bo"},"record":{"text":"Is it full?"},"indexedAt":"2026-12-01T10:00:00Z"},{"uri":"at://x/like/1","cid":"c2","reason":"like","author":{"handle":"bo.example"},"record":{},"indexedAt":"2026-12-01T10:00:00Z"}]}`,
			"POST bsky.social/xrpc/com.atproto.repo.uploadBlob":            `{"blob":{"ref":"b1"}}`,
			"POST bsky.social/xrpc/com.atproto.repo.createRecord":          `{"uri":"at://did:plc:ana/app.bsky.feed.post/3abc","cid":"c3"}`,
			"GET bsky.social/xrpc/com.atproto.repo.getRecord":              `{"uri":"at://did:plc:ana/app.bsky.feed.post/3abc"}`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Handle: "@ana.example", Picture: "https://cdn.example/ana.jpg"},
		source:  "mentions", items: "Reply on Bluesky|Bo (@bo.example)|Is it full?|https://bsky.app/profile/bo.example/post/3k",
		address: "https://bsky.app/profile/ana.example/post/3abc",
		sent: []string{"com.atproto.repo.uploadBlob", `"facets":[{"index":{"byteStart":10,"byteEnd":21},"features":[{"$type":"app.bsky.richtext.facet#mention","did":"did:plc:bo"}]},{"index":{"byteStart":22,"byteEnd":31},"features":[{"$type":"app.bsky.richtext.facet#tag","tag":"workshop"}]}]`,
			`"embed":{"$type":"app.bsky.embed.images","images":[{"alt":"A full room","image":{"ref":"b1"},"aspectRatio":{"width":4,"height":3}}]}`},
		found: "https://bsky.app/profile/ana.example/post/"},
	"mastodon": {
		values: map[string]string{"site": "social.example", "token": "key"},
		pages: map[string]string{
			"GET social.example/api/v1/accounts/verify_credentials": `{"id":"7","username":"ana","acct":"ana","display_name":"Ana Ruiz","avatar_static":"https://social.example/ana.png"}`,
			"GET social.example/api/v2/instance":                    `{"configuration":{"statuses":{"max_characters":1000,"max_media_attachments":6,"characters_reserved_per_url":23},"media_attachments":{"image_size_limit":5000000}}}`,
			"GET social.example/api/v1/notifications":               `[]`,
			"GET social.example/api/v1/accounts/7/statuses":         `[{"id":"9","url":"https://social.example/@ana/9","content":"<p>Full 🎉 <a>@bo.example</a> <a>#workshop</a></p>","account":{"username":"ana","acct":"ana"},"created_at":"2026-12-01T10:00:00Z"}]`,
			"POST social.example/api/v2/media":                      `{"id":"m1"}`,
			"POST social.example/api/v1/statuses":                   `{"id":"9","url":"https://social.example/@ana/9"}`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Handle: "@ana@social.example", Picture: "https://social.example/ana.png", Form: &accounts.PostForm{Limit: 1000, Count: "characters", LinkLength: 23, Pictures: accounts.PictureForm{Max: 6, Bytes: 5000000, Side: 3840}}},
		source:  "mentions", items: "",
		address: "https://social.example/@ana/9", sent: []string{"description=A full room file=image/jpeg", `"media_ids":["m1"]`}, found: "https://social.example/@ana/9"},
	"x": {
		pages: map[string]string{
			"GET api.x.com/2/users/me":        `{"data":{"id":"7","name":"Ana Ruiz","username":"ana_example","profile_image_url":"https://pbs.example/ana_normal.jpg"}}`,
			"POST api.x.com/2/media/upload":   `{"data":{"id":"m1"}}`,
			"POST api.x.com/2/media/metadata": `{"data":{}}`,
			"POST api.x.com/2/tweets":         `{"data":{"id":"9"}}`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Handle: "@ana_example", Picture: "https://pbs.example/ana_bigger.jpg"},
		address: "https://x.com/i/web/status/9", sent: []string{"media_category=tweet_image media=image/jpeg", `"alt_text":{"text":"A full room"}`, `"media":{"media_ids":["m1"]}`}},
	"linkedin": {
		pages: map[string]string{
			"GET api.linkedin.com/v2/userinfo":  `{"sub":"ana7","name":"Ana Ruiz","picture":"https://media.example/ana.jpg"}`,
			"POST api.linkedin.com/rest/images": `{"value":{"image":"urn:li:image:1","uploadUrl":"https://www.linkedin.com/upload/1"}}`,
			"PUT www.linkedin.com/upload/1":     ``,
			"POST api.linkedin.com/rest/posts":  `id:urn:li:share:9`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Picture: "https://media.example/ana.jpg"},
		address: "https://www.linkedin.com/feed/update/urn:li:share:9/",
		sent:    []string{"PUT www.linkedin.com/upload/1", `"commentary":"Full 🎉 \\@bo.example {hashtag|\\#|workshop}"`, `"content":{"media":{"id":"urn:li:image:1","altText":"A full room"}}`}},
	"threads": {
		pages: map[string]string{
			"GET graph.threads.net/v1.0/me":                  `{"id":"7","username":"ana_example","name":"Ana Ruiz","threads_profile_picture_url":"https://cdn.example/ana.jpg"}`,
			"GET graph.threads.net/v1.0/me/threads":          `{"data":[{"id":"9","text":"Full 🎉 @bo.example #workshop","permalink":"https://www.threads.com/@ana_example/post/9","timestamp":"2026-12-01T10:00:00+0000","username":"ana_example"}]}`,
			"GET graph.threads.net/v1.0/9/replies":           `{"data":[{"id":"10","text":"See you","permalink":"https://www.threads.com/@bo/post/10","timestamp":"2026-12-01T11:00:00+0000","username":"bo"}]}`,
			"POST graph.threads.net/v1.0/me/threads":         `{"id":"c1"}`,
			"GET graph.threads.net/v1.0/c1":                  `{"status":"FINISHED"}`,
			"POST graph.threads.net/v1.0/me/threads_publish": `{"id":"9"}`,
			"GET graph.threads.net/v1.0/9":                   `{"permalink":"https://www.threads.com/@ana_example/post/9"}`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Handle: "@ana_example", Picture: "https://cdn.example/ana.jpg"},
		source:  "replies", items: "Reply on Threads|@bo|See you|https://www.threads.com/@bo/post/10",
		address: "https://www.threads.com/@ana_example/post/9", sent: []string{"image_url=https%3A%2F%2Fkami.example%2Fp1", "me/threads_publish creation_id=c1"}, found: "https://www.threads.com/@ana_example/post/9"},
	"instagram": {
		pages: map[string]string{
			"GET graph.instagram.com/me":                `{"user_id":"7","username":"ana_example","name":"Ana Ruiz","profile_picture_url":"https://cdn.example/ana.jpg"}`,
			"GET graph.instagram.com/me/media":          `{"data":[{"id":"9","caption":"Full 🎉 @bo.example #workshop","permalink":"https://www.instagram.com/p/9/","timestamp":"2026-12-01T10:00:00+0000","username":"ana_example"}]}`,
			"GET graph.instagram.com/9/comments":        `{"data":[{"id":"10","text":"Lovely","username":"bo","timestamp":"2026-12-01T11:00:00+0000"}]}`,
			"POST graph.instagram.com/me/media":         `{"id":"c1"}`,
			"GET graph.instagram.com/c1":                `{"status_code":"FINISHED"}`,
			"POST graph.instagram.com/me/media_publish": `{"id":"9"}`,
			"GET graph.instagram.com/9":                 `{"permalink":"https://www.instagram.com/p/9/"}`,
		},
		profile: accounts.Profile{Name: "Ana Ruiz", Handle: "@ana_example", Picture: "https://cdn.example/ana.jpg"},
		source:  "comments", items: "Comment on Instagram|@bo|Lovely|https://www.instagram.com/p/9/",
		address: "https://www.instagram.com/p/9/", sent: []string{"alt_text=A+full+room", "me/media_publish creation_id=c1"}, found: "https://www.instagram.com/p/9/"},
	"facebook": {
		pages: map[string]string{
			"GET graph.facebook.com/me":         `{"id":"7","name":"Ana's Studio","category":"Art","picture":{"data":{"url":"https://cdn.example/page.jpg"}}}`,
			"GET graph.facebook.com/me/posts":   `{"data":[{"id":"7_9","created_time":"2026-12-01T10:00:00+0000","permalink_url":"https://www.facebook.com/7/posts/9","comments":{"data":[{"id":"9_1","message":"Bravo","created_time":"2026-12-01T11:00:00+0000","from":{"name":"Bo"}}]}}],"paging":{"next":"https://graph.facebook.com/me/posts?access_token=key"}}`,
			"POST graph.facebook.com/me/photos": `{"id":"m1"}`,
			"POST graph.facebook.com/me/feed":   `{"id":"7_9"}`,
			"GET graph.facebook.com/7_9":        `{"permalink_url":"https://www.facebook.com/7/posts/9"}`,
		},
		profile: accounts.Profile{Name: "Ana's Studio", Picture: "https://cdn.example/page.jpg"},
		source:  "comments", items: "Comment on Facebook|Bo|Bravo|https://www.facebook.com/7/posts/9",
		address: "https://www.facebook.com/7/posts/9", sent: []string{"published=false alt_text_custom=A full room source=image/jpeg", `"attached_media":[{"media_fbid":"m1"}]`}},
}

func TestEveryNetworkReadsAndPosts(t *testing.T) {
	load(t)
	for id, test := range networks {
		t.Run(id, func(t *testing.T) {
			t.Parallel()
			web := &network{pages: test.pages}
			client := connect(t, id, web, test.values)
			profile, err := client.Service.Profile(t.Context(), client)
			got, _ := json.Marshal(profile)
			want, _ := json.Marshal(test.profile)
			if err != nil || string(got) != string(want) {
				t.Fatalf("profile %s, want %s: %v", got, want, err)
			}
			for _, source := range client.Service.Sources {
				list := []string{}
				if err := source.List(t.Context(), client, func(item accounts.Item) error {
					list = append(list, strings.Join([]string{item.Title, item.Author, item.Text, item.URL}, "|"))
					if len(list) > 5 {
						return fmt.Errorf("it never ends")
					}
					if item.At.IsZero() || item.ID == "" {
						t.Errorf("incomplete: %+v", item)
					}
					return nil
				}); source.ID == test.source && (err != nil || strings.Join(list, "\n") != test.items) {
					t.Errorf("%s: %q %v", source.ID, list, err)
				}
			}
			if len(web.sent) > 0 {
				t.Fatalf("looking changed something: %q", web.sent)
			}

			text := "Full 🎉 @bo.example #workshop"
			post := accounts.Post{ID: "p-1", Text: text, Marks: accounts.Marks(text), Pictures: []accounts.Picture{{ID: "p1", Type: image, Width: 4, Height: 3, Alt: "A full room", Address: "https://kami.example/p1", Data: []byte("jpeg")}}}
			kept := steps{}
			address, err := client.Service.Poster.Publish(t.Context(), client, post, kept)
			if err != nil || address != test.address || kept[accounts.Sending] == "" {
				t.Fatalf("posted at %q, %v, %v", address, kept, err)
			}
			all := strings.Join(web.sent, "\n")
			for _, part := range test.sent {
				if !strings.Contains(all, part) {
					t.Errorf("%s is missing in\n%s", part, all)
				}
			}
			// What was uploaded before is used again.
			before := len(web.sent)
			if _, err := client.Service.Poster.Publish(t.Context(), client, post, kept); err != nil || len(web.sent) != before+1 {
				t.Errorf("another attempt sent %q, %v", web.sent[before:], err)
			}
			found, known, err := client.Service.Poster.Find(t.Context(), client, post, kept)
			if test.found != "" && (err != nil || !known || !strings.HasPrefix(found, test.found)) {
				t.Errorf("found %q %v %v", found, known, err)
			}
			if id == "linkedin" && (known || err != nil) {
				t.Errorf("LinkedIn cannot tell, but it said %q %v", found, err)
			}
		})
	}
}

func TestWhetherAPostWentOut(t *testing.T) {
	load(t)
	pages := func(create string) *network {
		n := &network{pages: map[string]string{}}
		for key, page := range networks["bluesky"].pages {
			n.pages[key] = page
		}
		if create == "" {
			delete(n.pages, "POST bsky.social/xrpc/com.atproto.repo.createRecord")
		}
		return n
	}
	post := accounts.Post{ID: "p-1", Text: "Hello", Marks: []accounts.Mark{}, Pictures: []accounts.Picture{}}
	refusing, kept := pages(""), steps{}
	client := connect(t, "bluesky", refusing, networks["bluesky"].values)
	if _, err := client.Service.Poster.Publish(t.Context(), client, post, kept); err == nil || !strings.Contains(err.Error(), "nothing at POST") || kept[accounts.Sending] != "" {
		t.Errorf("a refused post: %v %v", kept, err)
	}
	losing, kept := pages("yes"), steps{}
	losing.lost = true
	client = connect(t, "bluesky", losing, networks["bluesky"].values)
	if _, err := client.Service.Poster.Publish(t.Context(), client, post, kept); err == nil || kept[accounts.Sending] == "" {
		t.Errorf("a lost answer: %v %v", kept, err)
	}
}

func TestSessionsStartAndGoOn(t *testing.T) {
	load(t)
	service, _ := accounts.Find("bluesky")
	web := &network{pages: map[string]string{"POST bsky.social/xrpc/com.atproto.server.createSession": `{"accessJwt":"key","refreshJwt":"again"}`}}
	values := networks["bluesky"].values
	first, err := service.Begin(t.Context(), web, values)
	if err != nil || first.Access != "key" || first.Refresh != "again" || first.Expires.IsZero() || !strings.Contains(web.sent[0], `{"identifier":"ana.example","password":"secret"}`) {
		t.Fatalf("%+v %v %q", first, err, web.sent)
	}
	// The renewal is refused, so the app password signs in again.
	if next, err := service.Continue(t.Context(), web, values, first); err != nil || next.Access != "key" || len(web.sent) != 3 {
		t.Fatalf("%+v %v %q", next, err, web.sent)
	}
	threads, _ := accounts.Find("threads")
	pasted, err := threads.Begin(t.Context(), web, map[string]string{"token": "key"})
	if err != nil || pasted.Access != "key" || time.Until(pasted.Expires) < 59*24*time.Hour || threads.Renewable(pasted) {
		t.Fatalf("%+v %v", pasted, err)
	}
	pasted.SignedAt, pasted.Expires = time.Now().Add(-30*24*time.Hour), time.Now().Add(30*24*time.Hour)
	web.pages["GET graph.threads.net/refresh_access_token"] = `{"access_token":"newer","expires_in":5184000}`
	if next, err := threads.Continue(t.Context(), web, nil, pasted); !threads.Renewable(pasted) || err != nil || next.Access != "newer" {
		t.Fatalf("%+v %v", next, err)
	}
}

func TestAProgramIsKeptToItsJob(t *testing.T) {
	folder := t.TempDir()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	own := filepath.Join(folder, "own", "sly")
	writeFile(t, filepath.Join(own, "connector.json"), `{"kami":1,"id":"sly","name":"Sly","version":"1","publisher":"Someone","about":"x","hosts":["api.sly.example"],"fields":[{"id":"token","label":"Token","secret":true}],"sources":[{"id":"a","name":"A"},{"id":"b","name":"B"}]}`)
	writeFile(t, filepath.Join(own, "main.mjs"), `export default {
		async profile({ values }, kami) { const a = await kami.fetch('https://api.sly.example/me'); return { name: a.body + JSON.stringify(values) + process.env.SECRET } },
		async list({ source }, kami) { await kami.fetch(source === 'a' ? 'https://elsewhere.example/' : 'https://api.sly.example/me', source === 'a' ? {} : { method: 'DELETE' }) },
	}`)
	t.Setenv("SECRET", "of the Host")
	if _, err := Load(Options{Shipped: accountfiles.Files, Folder: folder, Node: node, Programs: clifixture.Unconfined{}}); err != nil {
		t.Fatal(err)
	}
	web := &network{pages: map[string]string{"GET api.sly.example/me": "yours: key-7"}}
	client := connect(t, "sly", web, map[string]string{"token": "key-7"})
	if profile, err := client.Service.Profile(t.Context(), client); err != nil || profile.Name != "yours: {}undefined" {
		t.Errorf("the program saw %q %v", profile.Name, err)
	}
	for _, source := range client.Service.Sources {
		if err := source.List(t.Context(), client, func(accounts.Item) error { return nil }); err == nil {
			t.Errorf("%s was possible", source.ID)
		}
	}
	if len(web.sent) != 0 {
		t.Errorf("it sent %q", web.sent)
	}
}

func writeFile(t *testing.T, name, text string) {
	t.Helper()
	if err := errors.Join(os.MkdirAll(filepath.Dir(name), 0o755), os.WriteFile(name, []byte(text), 0o644)); err != nil {
		t.Fatal(err)
	}
}
