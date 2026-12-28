package activity

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
)

// Path is where the owner's apps read the list.
const Path = "/v1/activity"

const (
	usualPage = 30
	largest   = 100
)

// Handler serves the list. Like all of the Host's API it needs the token that only the
// Controller has, which checks the owner's sign-in.
func (l *List) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+Path, func(w http.ResponseWriter, r *http.Request) {
		before, err := readCursor(r.URL.Query().Get("before"))
		limit := usualPage
		if text := r.URL.Query().Get("limit"); err == nil && text != "" {
			limit, err = strconv.Atoi(text)
		}
		if err != nil || limit < 1 || limit > largest {
			answer(w, http.StatusBadRequest, map[string]string{"error": "invalid_page"})
			return
		}
		answer(w, http.StatusOK, l.Read(r.Context(), before, limit))
	})
	mux.HandleFunc("GET "+Path+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		entry, err := l.Get(r.Context(), r.PathValue("id"))
		switch {
		case errors.Is(err, ErrNotFound):
			answer(w, http.StatusNotFound, map[string]string{"error": "not_found"})
		case err != nil:
			slog.Error("read one thing that Kami did", "error", err)
			answer(w, http.StatusServiceUnavailable, map[string]string{"error": "storage_unavailable"})
		default:
			answer(w, http.StatusOK, entry)
		}
	})
	return mux
}

func answer(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
