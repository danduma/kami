package host

import (
	"slices"
	"testing"

	"kami/harness/agent"
	"kami/internal/apps"
)

func TestThePostsAppShowsPosts(t *testing.T) {
	c, _, other := pages(t)
	before := len(listed(t, c))
	if err := shipPosts(t.Context(), c.store); err != nil {
		t.Fatal(err)
	}
	list := listed(t, c)
	at := slices.IndexFunc(list, func(app apps.App) bool { return app.Title == "Posts" })
	if len(list) != before+1 || at < 0 {
		t.Fatalf("%+v", list)
	}
	posts := list[at]
	if posts.Market || posts.Presentation == nil || !slices.Equal(posts.Presentation.Shows, []string{"post"}) || posts.Presentation.Widget == nil {
		t.Fatalf("%+v %+v", posts, posts.Presentation)
	}
	for _, name := range []string{"post_read", "post_edit", "post_picture"} {
		if !slices.Contains(c.offered(posts, other), name) {
			t.Fatal("the page has no " + name)
		}
	}
	job, err := c.host.kamiTools(t.Context(), apps.JobProcess{App: posts.ID, Session: "a-run", Temporary: t.TempDir()})
	if err != nil || slices.ContainsFunc(job, func(tool agent.Tool) bool { return tool.Spec().Name == "post_edit" }) {
		t.Fatal("a job has the tools of a page", err)
	}
}

func listed(t *testing.T, c *connected) []apps.App {
	t.Helper()
	list, err := c.store.List(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return list
}
