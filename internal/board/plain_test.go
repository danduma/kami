package board

import (
	"strings"
	"testing"
)

func TestANoticeHasNoMarkdown(t *testing.T) {
	for _, one := range []struct{ name, markdown, want string }{
		{"table", "I found **two**:\n\n| Hotel | Total | Gym |\n|:---|---:|---|\n| Lark | **US$87** | |\n| Reed \\| Co | US$76 | *Basic* |\n\nLark is best.", "I found two:\nHotel · Total · Gym\nLark · US$87\nReed | Co · US$76 · Basic\nLark is best."},
		{"blocks", "# Done\n\n> See [the guide](https://example.com/a)\n\n---\n\n- [x] one\n* two\n\n```sh\nls -a\n```", "Done\nSee the guide\n• one\n• two\nls -a"},
		{"words", "***Both***, _this_, __that__, ~~gone~~, `code`, <https://example.com>", "Both, this, that, gone, code, https://example.com"},
		{"no marks", "2 * 3 * 4, snake_case_name, a | b, -5, #7 and 1. first", "2 * 3 * 4, snake_case_name, a | b, -5, #7 and 1. first"},
	} {
		if got := plainText(one.markdown); got != one.want {
			t.Errorf("%s:\n%q\nwant\n%q", one.name, got, one.want)
		}
	}
	store, _ := open(t)
	_ = store.Announce(Notice{SessionID: "s", Text: strings.Repeat("a", 495) + " **important**"})
	rows, _ := store.NoticesAfter(0)
	if strings.Contains(rows[0].Text, "*") || !strings.HasSuffix(rows[0].Text, "…") {
		t.Fatalf("cut inside a mark: %q", rows[0].Text)
	}
}
