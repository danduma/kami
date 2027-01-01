package documents

import (
	"cmp"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"

	"kami/internal/pictures"
)

const Path = "/v1/documents"

const pageSize = 100

// Handler serves the list and the files. Place fills in the chat of a document, and clears
// it if the owner cannot open that chat.
type Handler struct {
	Store     *Store
	Place     func(*Document)
	Connected Connected
}

func reply(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(value)
}

func (h Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	id, rest, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, Path+"/"), "/")
	if rest == "text" {
		h.text(w, r, id)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		reply(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	if r.URL.Path == Path {
		h.list(w, r)
		return
	}
	if rest != "content" {
		http.NotFound(w, r)
		return
	}
	file, info, err := h.Store.open(id)
	if err != nil {
		reply(w, http.StatusNotFound, map[string]string{"error": ErrNotFound.Error()})
		return
	}
	defer file.Close()
	if pictures.Serve(w, r, "document\x00"+id+"\x00"+info.ModTime().String(), info.Size(), func() ([]byte, error) { return io.ReadAll(file) }) {
		return
	}
	// Always a download: a page that Kami wrote must not run with the owner's sign-in.
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": info.Name()}))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}

// text reads and writes a document that is a text. The version tells whether somebody
// else changed it.
func (h Handler) text(w http.ResponseWriter, r *http.Request, id string) {
	var result struct {
		Version string  `json:"version"`
		Text    *string `json:"text,omitempty"`
	}
	var err error
	switch r.Method {
	case http.MethodGet:
		var data []byte
		if data, result.Version, err = h.Store.read(id); err == nil && result.Version != r.URL.Query().Get("known") {
			text := string(data)
			result.Text = &text
		}
	case http.MethodPut:
		var input struct {
			Version string `json:"version"`
			Text    string `json:"text"`
		}
		// JSON writes some characters as six.
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 6*MaxText+1024)).Decode(&input) != nil {
			reply(w, http.StatusBadRequest, map[string]string{"error": "invalid_document"})
			return
		}
		result.Version, err = h.Store.Write(id, input.Version, []byte(input.Text))
	default:
		reply(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}
	switch {
	case err == nil:
		w.Header().Set("Cache-Control", "private, no-store")
		reply(w, http.StatusOK, result)
	case errors.Is(err, ErrNotFound), errors.Is(err, os.ErrNotExist):
		reply(w, http.StatusNotFound, map[string]string{"error": ErrNotFound.Error()})
	case errors.Is(err, ErrChanged):
		reply(w, http.StatusConflict, map[string]string{"error": ErrChanged.Error()})
	case errors.Is(err, ErrNotEditable):
		reply(w, http.StatusUnprocessableEntity, map[string]string{"error": ErrNotEditable.Error()})
	default:
		slog.Error("open a document", "error", err)
		reply(w, http.StatusInternalServerError, map[string]string{"error": "document_unavailable"})
	}
}

func (h Handler) list(w http.ResponseWriter, r *http.Request) {
	offset := 0
	if raw := r.URL.Query().Get("offset"); raw != "" {
		var err error
		if offset, err = strconv.Atoi(raw); err != nil || offset < 0 {
			reply(w, http.StatusBadRequest, map[string]string{"error": "invalid_offset"})
			return
		}
	}
	// `in` is empty for what Kami made, "all", or a connected account.
	in, locations := r.URL.Query().Get("in"), []Location{}
	if h.Connected != nil {
		var err error
		if locations, err = h.Connected.Places(); err != nil {
			slog.Error("list the connected files", "error", err)
			reply(w, http.StatusServiceUnavailable, map[string]string{"error": "connections_unavailable"})
			return
		}
	}
	all := []Document{}
	if in == "" || in == "all" {
		all = h.Store.Recent()
	}
	var chosen []string
	for _, location := range locations {
		if in == "all" || in == location.ID {
			chosen = append(chosen, location.ID)
		}
	}
	if len(chosen) > 0 {
		// One more than the page tells whether there is a next one.
		files, err := h.Connected.Files(r.Context(), chosen, offset+pageSize+1)
		if err != nil {
			slog.Error("list the connected files", "error", err)
			reply(w, http.StatusServiceUnavailable, map[string]string{"error": "connections_unavailable"})
			return
		}
		all = append(all, files...)
		slices.SortStableFunc(all, func(a, b Document) int { return cmp.Compare(b.UpdatedAt, a.UpdatedAt) })
	}
	start := min(offset, len(all))
	end := min(start+pageSize, len(all))
	page := struct {
		Documents  []Document `json:"documents"`
		NextOffset int        `json:"nextOffset,omitempty"`
		Locations  []Location `json:"locations"`
	}{Documents: all[start:end], Locations: locations}
	if end < len(all) {
		page.NextOffset = end
	}
	if h.Place != nil {
		for i := range page.Documents {
			if page.Documents[i].Location == "" {
				h.Place(&page.Documents[i])
			}
		}
	}
	reply(w, http.StatusOK, page)
}
