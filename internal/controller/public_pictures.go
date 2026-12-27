package controller

import (
	"io"
	"net/http"
	"regexp"
	"strings"

	"kami/internal/connectors"
)

var pictureToken = regexp.MustCompile(`^[a-z2-7]{26}$`)

// publicPicture gives a social network the picture of a post that is being sent. The
// token is the only key to it, and the Host forgets it when the post is out.
func (m *Manager) publicPicture(w http.ResponseWriter, r *http.Request) {
	accountID, token, found := strings.Cut(strings.TrimPrefix(r.URL.Path, connectors.PublicPath), "/")
	if r.Method != http.MethodGet && r.Method != http.MethodHead || !found || !userName.MatchString(accountID) || !pictureToken.MatchString(token) {
		http.NotFound(w, r)
		return
	}
	account, err := m.Store.Get(r.Context(), accountID)
	if err != nil || account.DesiredState != running || account.HostEndpoint == "" {
		http.NotFound(w, r)
		return
	}
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, account.HostEndpoint+connectors.Path+"/public/"+token, nil)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	request.Header.Set("Authorization", "Bearer "+account.HostToken)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer response.Body.Close()
	kind := response.Header.Get("Content-Type")
	if response.StatusCode != http.StatusOK || !strings.HasPrefix(kind, "image/") {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Length", response.Header.Get("Content-Length"))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		_, _ = io.Copy(w, response.Body)
	}
}
