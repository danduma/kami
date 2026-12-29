package programs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"kami/internal/connectors"
)

// Path is below that of the connections, because they are on one page.
const Path = connectors.Path + "/programs"

// Handler is for the owner's own apps. Their buttons ask before they send anything.
func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+Path, func(w http.ResponseWriter, r *http.Request) { answer(w, s.List(r.Context()), nil) })
	mux.HandleFunc("GET "+Path+"/{id}/account", func(w http.ResponseWriter, r *http.Request) {
		password, err := s.Password(r.PathValue("id"))
		answer(w, map[string]string{"password": password}, err)
	})
	mux.HandleFunc("POST "+Path+"/{id}/{action}", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Wish
			Address string `json:"address"`
			Copy    string `json:"copy"`
			Forget  bool   `json:"forget"`
		}
		if r.ContentLength != 0 {
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&in); err != nil {
				answer(w, nil, errors.New("this request cannot be read"))
				return
			}
		}
		id := r.PathValue("id")
		later := func(do func(context.Context) error) error { // It takes minutes, and goes on if the page is closed.
			if _, known := find(id); !known {
				return ErrUnknown
			}
			go func() {
				problem := ""
				if err := do(context.WithoutCancel(r.Context())); err != nil {
					slog.Error("a program beside Kami", "program", id, "action", r.PathValue("action"), "error", err)
					problem = err.Error()
				}
				if one := s.get(id); one.Wanted && one.Problem != problem {
					if err := s.edit(id, func(k *saved) { k.Problem = problem }); err != nil {
						slog.Error("save the state of a program", "program", id, "error", err)
					}
				}
			}()
			return nil
		}
		var err error
		switch r.PathValue("action") {
		case "install":
			err = s.Install(r.Context(), id, in.Wish)
		case "address":
			err = s.SetAddress(r.Context(), id, in.Address)
		case "start":
			err = later(func(ctx context.Context) error { return s.Turn(ctx, id, true) })
		case "stop":
			err = later(func(ctx context.Context) error { return s.Turn(ctx, id, false) })
		case "copy":
			err = later(func(ctx context.Context) error { return s.Copy(ctx, id) })
		case "restore":
			err = later(func(ctx context.Context) error { return s.Restore(ctx, id, in.Copy) })
		case "remove":
			err = later(func(ctx context.Context) error { return s.Remove(ctx, id, in.Forget) })
		default:
			http.NotFound(w, r)
			return
		}
		answer(w, map[string]bool{"ok": true}, err)
	})
	return mux
}

func answer(w http.ResponseWriter, value any, err error) {
	status := http.StatusOK
	if err != nil {
		status, value = http.StatusUnprocessableEntity, map[string]string{"error": "program_problem", "message": err.Error()}
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
