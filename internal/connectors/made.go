package connectors

import (
	"net/url"
	"strings"
)

// made reports a change that went through without a request that is kept. title is for a
// change without a reason.
func (t tool) made(c Connection, reason, title, detail string) {
	t.service.again(c)
	if t.service.options.Made == nil {
		return
	}
	if reason = strings.TrimSpace(reason); reason != "" {
		title = clip(reason, 200)
	}
	t.service.options.Made(t.scope, c, title, detail)
}

func hostOf(address string) string {
	u, err := url.Parse(address)
	if err != nil {
		return ""
	}
	return u.Host
}
