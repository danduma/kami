package connectors

import (
	"encoding/json"
	"strings"
	"testing"

	"kami/internal/cards"
)

func TestAPageShowsAndEditsAPostButNeverSendsIt(t *testing.T) {
	f := newPosts(t)
	call := func(scope Scope, name, args string) (string, error) {
		t.Helper()
		for _, tool := range f.PostTools(scope) {
			if tool.Spec().Name == name {
				return tool.Execute(t.Context(), json.RawMessage(args))
			}
		}
		t.Fatal("no tool " + name)
		return "", nil
	}
	all := Scope{All: true}
	if _, err := f.publish(t, `{"text":"Hello","pictures":[{"path":"room.png","alt":"A room"}],"networks":[{"connection":"chirp"},{"connection":"square"}]}`); err != nil {
		t.Fatal(err)
	}
	r := f.waiting(t)
	var list struct{ Posts []cards.Post }
	out, err := call(all, "post_read", `{}`)
	if err != nil || json.Unmarshal([]byte(out), &list) != nil || len(list.Posts) != 1 || list.Posts[0].Hash != r.Hash {
		t.Fatal(out, err)
	}
	post := list.Posts[0]
	edit := func(version, text string) (changed bool, now cards.Post) {
		t.Helper()
		args, _ := json.Marshal(map[string]any{"id": post.ID, "version": version, "text": text, "pictures": []any{map[string]string{"hash": post.Pictures[0].Hash, "alt": "Empty"}}, "targets": []any{map[string]any{"connection": "chirp", "on": false, "text": nil}}})
		out, err := call(all, "post_edit", string(args))
		var answer struct {
			Changed bool
			Post    cards.Post
		}
		if err != nil || json.Unmarshal([]byte(out), &answer) != nil {
			t.Fatal(out, err)
		}
		return answer.Changed, answer.Post
	}
	changed, next := edit(post.Hash, "Edited")
	if changed || next.Hash == post.Hash || next.Text != "Edited" || next.Pictures[0].Alt != "Empty" || next.Targets[0].On {
		t.Fatalf("%v %+v", changed, next)
	}
	if changed, now := edit(post.Hash, "Late"); !changed || now.Text != "Edited" {
		t.Fatalf("%v %+v", changed, now)
	}
	picture := next.Targets[1].Pictures[0].ID
	if out, err := call(all, "post_picture", `{"id":"`+post.ID+`","connection":"square","picture":"`+picture+`","width":90}`); err != nil || !strings.HasPrefix(out, "data:image/jpeg;base64,") {
		t.Fatal(out, err)
	}
	// Only the pictures of the post itself.
	if _, err := call(all, "post_picture", `{"id":"`+post.ID+`","connection":"square","picture":"../../connectors.sqlite"}`); err != ErrNotFound {
		t.Fatal(err)
	}
	// An App with one of the two connections sees nothing of a post for both.
	some := Scope{Connections: []string{"chirp"}}
	if out, err := call(some, "post_read", `{}`); err != nil || out != `{"posts":[]}` {
		t.Fatal(out, err)
	}
	if _, err := call(some, "post_read", `{"id":"`+post.ID+`"}`); err != ErrNotFound {
		t.Fatal(err)
	}
	for _, tool := range f.PostTools(Scope{All: true, ReadOnly: true}) {
		if tool.Spec().Name == "post_edit" {
			t.Fatal("a scope that only reads can edit")
		}
	}
	f.waiting(t) // It still waits for the owner.
}
