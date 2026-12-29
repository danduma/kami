package themes

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"kami/harness/attachments"
)

const Path = "/v1/themes"

// chatsPart is in the address of a chat's choice, so it is no name for a theme.
const chatsPart = "chats"

func escaped(slug string) string { return url.PathEscape(slug) }

func reply(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(value)
}

func refuse(w http.ResponseWriter, err error) {
	code, text := http.StatusServiceUnavailable, "themes_unavailable"
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, os.ErrNotExist):
		code, text = http.StatusNotFound, "theme_not_found"
	case errors.Is(err, ErrInvalid):
		code, text = http.StatusBadRequest, "invalid_theme"
	default:
		slog.Error("chat themes", "error", err)
	}
	reply(w, code, map[string]string{"error": text, "detail": err.Error()})
}

func (s *Store) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	first, second, _ := strings.Cut(strings.Trim(strings.TrimPrefix(r.URL.Path, Path), "/"), "/")
	switch {
	case first == "" && r.Method == http.MethodGet:
		s.show(w)
	case first == "" && r.Method == http.MethodPost: // The body is a picture.
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, attachments.MaxImageSourceBytes))
		if err != nil {
			reply(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "picture_too_large"})
			return
		}
		theme, err := s.Save(Draft{Name: r.URL.Query().Get("name"), Picture: data})
		if err != nil {
			refuse(w, err)
			return
		}
		reply(w, http.StatusCreated, theme)
	case first == chatsPart && second != "" && r.Method == http.MethodPut:
		var choice Choice
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&choice); err != nil {
			refuse(w, ErrInvalid)
			return
		}
		if err := s.Choose(second, choice); err != nil {
			refuse(w, err)
			return
		}
		s.show(w)
	case first != "" && second == "" && r.Method == http.MethodDelete:
		if err := s.Remove(first); err != nil {
			refuse(w, err)
			return
		}
		s.show(w)
	case (second == "light" || second == "dark") && (r.Method == http.MethodGet || r.Method == http.MethodHead):
		data, mime, err := s.picture(first, second)
		if err != nil {
			refuse(w, err)
			return
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// The address has the version in it.
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
	default:
		http.NotFound(w, r)
	}
}

func (s *Store) show(w http.ResponseWriter) {
	view, err := s.View()
	if err != nil {
		refuse(w, err)
		return
	}
	reply(w, http.StatusOK, view)
}
