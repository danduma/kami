package accounts

import (
	"net"
	"regexp"
	"strings"
)

var domainLabel = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")

// Website accepts only canonical DNS names. The same literal name is shown to
// the owner, bound to the encrypted key and checked on each HTTPS request.
func Website(host string) bool {
	if len(host) > 253 || net.ParseIP(host) != nil {
		return false
	}
	labels := strings.Split(host, ".")
	if len(labels) < 2 {
		return false
	}
	for _, label := range labels {
		if !domainLabel.MatchString(label) {
			return false
		}
	}
	return labels[len(labels)-1][0] >= 'a'
}
