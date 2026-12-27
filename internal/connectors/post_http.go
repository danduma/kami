package connectors

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strconv"

	"kami/internal/cards"
	"kami/thirdparty/accounts"
)

func (s *Service) handlePosts(mux *http.ServeMux) {
	const one = Path + "/posts/{id}"
	mux.HandleFunc("GET "+one, func(w http.ResponseWriter, r *http.Request) {
		post, err := s.Post(r.PathValue("id"))
		respond(w, 200, post, err)
	})
	mux.HandleFunc("PUT "+one, func(w http.ResponseWriter, r *http.Request) {
		var in cards.PostEdit
		if !decode(w, r, &in) {
			return
		}
		post, err := s.EditPost(r.Context(), r.PathValue("id"), in)
		if errors.Is(err, errOld) {
			respond(w, 409, map[string]any{"error": err.Error(), "post": post}, nil)
			return
		}
		respond(w, 200, post, err)
	})
	mux.HandleFunc("POST "+one+"/targets/{connection}", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Action string `json:"action"`
		}
		if !decode(w, r, &in) {
			return
		}
		err := s.SettlePost(r.PathValue("id"), r.PathValue("connection"), in.Action)
		if err != nil {
			respond(w, 0, nil, err)
			return
		}
		post, err := s.Post(r.PathValue("id"))
		respond(w, 200, post, err)
	})
	picture := func(w http.ResponseWriter, data []byte, kind string, err error) {
		if err != nil {
			respond(w, 0, nil, err)
			return
		}
		w.Header().Set("Content-Type", kind)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "private, max-age=86400")
		_, _ = w.Write(data)
	}
	mux.HandleFunc("GET "+Path+"/pictures/{picture}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("picture")
		if !pictureID.MatchString(id) {
			respond(w, 0, nil, ErrNotFound)
			return
		}
		width, _ := strconv.Atoi(r.URL.Query().Get("width"))
		data, kind, err := s.smaller(id, min(width, 4096))
		picture(w, data, kind, err)
	})
	mux.HandleFunc("GET "+Path+"/avatars/{connection}", func(w http.ResponseWriter, r *http.Request) {
		data, kind, err := s.avatar(r.Context(), r.PathValue("connection"))
		picture(w, data, kind, err)
	})
	mux.HandleFunc("GET "+Path+"/public/{token}", s.servePublic)
}

// avatar is the profile picture of an account, kept here so that no client asks the
// network for it.
func (s *Service) avatar(ctx context.Context, connection string) ([]byte, string, error) {
	c, err := s.store.connection(connection)
	if err != nil {
		return nil, "", err
	}
	address := s.profile(ctx, c, false).Picture
	if address == "" {
		return nil, "", ErrNotFound
	}
	file := s.postFile("avatars", digest([]byte(address)))
	data, err := os.ReadFile(file)
	if err != nil {
		if data, err = s.download(ctx, address, 5<<20); err != nil {
			return nil, "", ErrNotFound
		}
		source, err := openPicture(data)
		if err != nil {
			return nil, "", ErrNotFound
		}
		if data, _, _, err = fit(source, accounts.PictureForm{Side: 200, JPEG: true}, false); err != nil {
			return nil, "", err
		}
		if err := writeOnce(file, data); err != nil {
			return nil, "", err
		}
	}
	return data, "image/jpeg", nil
}
