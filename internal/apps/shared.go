package apps

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"kami/internal/shared"
)

// SharedNeeds are the databases that an App uses together with others, by name. It says so in
// kami.json: "shared": {"company": {"read": ["parties"], "write": ["touches"], "run": ["report"]}}.
type SharedNeeds map[string]shared.Access

// SharedNeeds reads them from the live build. The owner's own Apps have what they name, and
// one from the market only that part of it which the owner allowed.
func (s *Store) SharedNeeds(ctx context.Context, id string) (SharedNeeds, error) {
	s.appMu.RLock()
	raw, err := s.manifest(id)
	s.appMu.RUnlock()
	if err != nil || raw == nil {
		return nil, err
	}
	var content struct {
		Shared SharedNeeds `json:"shared"`
	}
	if err := json.Unmarshal(raw, &content); err != nil {
		return nil, fmt.Errorf("%w: kami.json: %v", ErrInvalid, err)
	}
	return content.Shared, nil
}

func (s *Store) sharedAccess(ctx context.Context, id, name string, job bool) (shared.Access, error) {
	app, err := s.Get(ctx, id)
	if err != nil {
		return shared.Access{}, err
	}
	needs, err := s.SharedNeeds(ctx, id)
	if err != nil {
		return shared.Access{}, err
	}
	access := needs[name]
	if app.Market {
		grants, err := s.Grants(ctx, id)
		if err != nil {
			return access, err
		}
		given := grants.Shared[name]
		access = shared.Access{Read: both(access.Read, given.Read), Write: both(access.Write, given.Write), Run: both(access.Run, given.Run)}
	}
	access.Author = shared.Author{Kind: "app", Name: app.Title, App: id}
	if job {
		access.Author.Kind = "job"
	}
	return access, nil
}

func both(wanted, given []string) []string {
	return slices.DeleteFunc(slices.Clone(wanted), func(name string) bool { return !slices.Contains(given, name) })
}

type jobRequest struct{}

func (s *Store) sharedRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/v1/apps/{id}/shared/{name}/{path...}", func(w http.ResponseWriter, r *http.Request) {
		if s.Shared == nil {
			http.NotFound(w, r)
			return
		}
		id, name, path := r.PathValue("id"), r.PathValue("name"), strings.Trim(r.PathValue("path"), "/")
		job, _ := r.Context().Value(jobRequest{}).(bool)
		access, err := s.sharedAccess(r.Context(), id, name, job)
		if err != nil {
			respond(w, nil, err)
			return
		}
		if r.Method == http.MethodPost && path == "keep" {
			if len(access.Write) == 0 {
				respond(w, nil, fmt.Errorf("%w: %s", errSharedNotAllowed, name))
				return
			}
			s.keepShared(w, r, id, name)
			return
		}
		s.Shared.Serve(w, r, name, path, access)
	})
}

var errSharedNotAllowed = errors.New("shared_not_allowed")

// keepShared puts an upload of the App into the shared database, where it stays without the App.
func (s *Store) keepShared(w http.ResponseWriter, r *http.Request, id, name string) {
	var in struct {
		AssetID string `json:"assetId"`
	}
	if err := decode(w, r, &in); err != nil {
		respond(w, nil, err)
		return
	}
	asset, err := s.Asset(r.Context(), id, in.AssetID)
	if err != nil {
		respond(w, nil, err)
		return
	}
	database, err := s.Shared.Get(r.Context(), name)
	if err != nil {
		respond(w, nil, ErrNotFound)
		return
	}
	content, err := s.openAsset(asset)
	if err != nil {
		respond(w, nil, err)
		return
	}
	defer content.Close()
	file, err := database.SaveFile(r.Context(), asset.Name, asset.MIME, content)
	respond(w, file, err)
}

// sharedFile finds a file of the databases that the App uses. Pages show it like an upload.
func (s *Store) sharedFile(ctx context.Context, id, file string) (*shared.Database, shared.File, error) {
	if s.Shared == nil {
		return nil, shared.File{}, ErrNotFound
	}
	needs, err := s.SharedNeeds(ctx, id)
	if err != nil {
		return nil, shared.File{}, err
	}
	for name := range needs {
		access, err := s.sharedAccess(ctx, id, name, false)
		if err != nil || len(access.Read)+len(access.Write) == 0 {
			continue
		}
		database, err := s.Shared.Get(ctx, name)
		if err != nil {
			continue
		}
		if content, found, err := database.OpenFile(ctx, file); err == nil {
			content.Close()
			return database, found, nil
		}
	}
	return nil, shared.File{}, ErrNotFound
}
