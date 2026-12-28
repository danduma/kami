package host

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"

	"kami/harness/memory"
	"kami/harness/tools"
)

const memoryPath = "/v1/memory"

// memoryRow is a note in the list of the Memory page.
type memoryRow struct {
	Path        string `json:"path"`
	Title       string `json:"title"`
	Type        string `json:"type,omitempty"`
	Description string `json:"description"`
	State       string `json:"state,omitempty"`
	Starts      string `json:"starts,omitempty"`
	Ends        string `json:"ends,omitempty"`
	Revision    string `json:"revision"`
	// Fixed notes are looked for by other parts, so they can be emptied but not deleted.
	Fixed bool `json:"fixed,omitempty"`
	// Broken is a file whose front matter cannot be read. Its text is the whole file.
	Broken bool `json:"broken,omitempty"`
	// Movable notes can be made private, or be taken out of there.
	Movable bool `json:"movable,omitempty"`
	// ChangedAt is in the list alone, in milliseconds.
	ChangedAt int64 `json:"changedAt,omitempty"`
}

type memoryNote struct {
	memoryRow
	Text string `json:"text"`
	// Heard is what other people have said of it.
	Heard []memory.Heard `json:"heardFrom,omitempty"`
}

func rowOfNote(n memory.Note) memoryRow {
	return memoryRow{n.Path, n.Title, n.Type, n.Description, n.State, n.Starts, n.Ends, n.Revision, memory.Fixed(n.Path), n.Broken, memory.CanBePrivate(n), 0}
}

// memoryRoutes let the owner read, search, edit and delete the notes of the memory folder.
func memoryRoutes(folder *memory.Folder) http.Handler {
	failed := func(w http.ResponseWriter, err error) {
		switch {
		case errors.Is(err, memory.ErrExists):
			settingsError(w, http.StatusConflict, "note_exists")
		case errors.Is(err, memory.ErrChanged):
			settingsError(w, http.StatusConflict, "memory_changed")
		case errors.Is(err, fs.ErrNotExist):
			settingsError(w, http.StatusNotFound, "note_not_found")
		default:
			slog.Error("memory page", "error", err)
			settingsError(w, http.StatusServiceUnavailable, "memory_unavailable")
		}
	}
	note := func(w http.ResponseWriter, n memory.Note, err error) {
		if err != nil {
			failed(w, err)
			return
		}
		settingsJSON(w, http.StatusOK, memoryNote{rowOfNote(n), n.Text(), n.Heard()})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+memoryPath, func(w http.ResponseWriter, _ *http.Request) {
		notes, err := folder.Notes()
		if err != nil {
			if len(notes) == 0 {
				failed(w, err)
				return
			}
			slog.Warn("read the memory", "error", err) // What can be read is still of use.
		}
		rows := make([]memoryRow, len(notes))
		for i, n := range notes {
			rows[i] = rowOfNote(n)
			rows[i].ChangedAt = n.Changed.UnixMilli()
		}
		settingsJSON(w, http.StatusOK, map[string]any{"notes": rows})
	})
	mux.HandleFunc("GET "+memoryPath+"/search", func(w http.ResponseWriter, r *http.Request) {
		query := strings.TrimSpace(r.URL.Query().Get("q"))
		if query == "" {
			settingsJSON(w, http.StatusOK, map[string]any{"found": 0, "notes": []any{}})
			return
		}
		// The owner finds what Kami finds.
		args, _ := json.Marshal(map[string]string{"action": "search", "query": query})
		found, err := tools.NativeMemory{Folder: folder}.Execute(r.Context(), args)
		if err != nil {
			failed(w, err)
			return
		}
		settingsJSON(w, http.StatusOK, json.RawMessage(found))
	})
	mux.HandleFunc("PUT "+memoryPath+"/private", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Path    string `json:"path"`
			Private bool   `json:"private"`
		}
		if !settingsInput(w, r, &input) {
			return
		}
		path, err := folder.Path(input.Path)
		if err != nil {
			settingsError(w, http.StatusBadRequest, "invalid_path")
			return
		}
		if n, err := folder.Read(path); err == nil && !memory.CanBePrivate(n) {
			settingsError(w, http.StatusConflict, "note_fixed")
			return
		}
		n, err := folder.SetPrivate(r.Context(), path, input.Private)
		note(w, n, err)
	})
	mux.HandleFunc(memoryPath+"/notes", func(w http.ResponseWriter, r *http.Request) {
		path, err := folder.Path(r.URL.Query().Get("path"))
		if err != nil {
			settingsError(w, http.StatusBadRequest, "invalid_path")
			return
		}
		switch r.Method {
		case http.MethodGet:
			n, err := folder.Read(path)
			note(w, n, err)
		case http.MethodPut:
			var input struct {
				Text        *string `json:"text"`
				Description string  `json:"description"`
				Title       string  `json:"title"`
				Revision    string  `json:"revision"`
			}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1000<<10))
			if decoder.Decode(&input) != nil || input.Text == nil || !errors.Is(decoder.Decode(new(any)), io.EOF) {
				settingsError(w, http.StatusBadRequest, "invalid_request")
				return
			}
			n, err := folder.Edit(r.Context(), path, memory.OwnerEdit{Text: *input.Text, Description: input.Description, Title: input.Title, Revision: input.Revision})
			note(w, n, err)
		case http.MethodDelete:
			if memory.Fixed(path) {
				settingsError(w, http.StatusConflict, "note_fixed")
				return
			}
			if err := folder.Delete(r.Context(), path, r.URL.Query().Get("revision")); err != nil {
				failed(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Allow", "GET, PUT, DELETE")
			settingsError(w, http.StatusMethodNotAllowed, "method_not_allowed")
		}
	})
	return mux
}
