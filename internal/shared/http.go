package shared

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"kami/harness/clock"
)

// Path is where the owner's own clients reach the shared databases.
const Path = "/v1/shared"

// Access is what somebody may do with one database. Write includes reading.
type Access struct {
	Author Author   `json:"-"`
	All    bool     `json:"-"`
	Read   []string `json:"read,omitempty"`
	Write  []string `json:"write,omitempty"`
	Run    []string `json:"run,omitempty"`
}

func allows(list []string, name string) bool {
	return slices.Contains(list, name) || slices.Contains(list, "*")
}
func (a Access) reads(name string) bool {
	return a.All || allows(a.Read, name) || allows(a.Write, name)
}
func (a Access) writes(name string) bool { return a.All || allows(a.Write, name) }
func (a Access) runs(name string) bool   { return a.All || allows(a.Run, name) }

var ErrNotAllowed = errors.New("shared_not_allowed")

func notAllowed(name string) error {
	return &Invalid{Code: ErrNotAllowed, Collection: name, Reason: "the App does not have this. It names what it uses in kami.json under shared"}
}

func status(err error) (int, error) {
	for _, known := range []struct {
		err    error
		status int
	}{{ErrNotFound, 404}, {ErrUnknownCommand, 404}, {ErrNotAllowed, 403}, {ErrLocked, 409}, {ErrChangeConflict, 409}, {ErrTooLarge, 413}, {ErrFull, 507}, {ErrInvalid, 400}} {
		if errors.Is(err, known.err) {
			return known.status, known.err
		}
	}
	return 503, errors.New("shared_unavailable")
}

func respond(w http.ResponseWriter, v any, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if err == nil {
		_ = json.NewEncoder(w).Encode(v)
		return
	}
	code, known := status(err)
	out := struct {
		Error string `json:"error"`
		*Invalid
	}{Error: known.Error()}
	if !errors.As(err, &out.Invalid) && code != 503 {
		out.Invalid = nil
	}
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(out)
}

func decode(w http.ResponseWriter, r *http.Request, into any) error {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
	if err := d.Decode(into); err != nil {
		return Refuse("the request is not valid JSON")
	}
	return nil
}

func listOptions(r *http.Request) (ListOptions, error) {
	q := r.URL.Query()
	opts := ListOptions{Search: q.Get("q"), OrderBy: q.Get("orderBy")}
	for name, into := range map[string]*int{"limit": &opts.Limit, "offset": &opts.Offset} {
		if raw := q.Get(name); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil {
				return opts, Refuse("%s is a number", name)
			}
			*into = n
		}
	}
	if raw := q.Get("where"); raw != "" && json.Unmarshal([]byte(raw), &opts.Where) != nil {
		return opts, Refuse("where is an object")
	}
	return opts, nil
}

// Serve answers what is below a database, for an App or for the owner:
//
//	GET  definitions
//	GET  records/{collection}?where=&q=&orderBy=&limit=&offset=
//	GET  records/{collection}/{id}
//	GET  history/{collection}/{id}
//	GET  sum/{collection}?field=&by=a,b&where=
//	POST records             {changes: [...]}
//	POST commands/{command}  {once, input}
//	GET  files/{file}
//	POST files?name=         the file itself
func (s *Store) Serve(w http.ResponseWriter, r *http.Request, name, path string, access Access) {
	ctx := r.Context()
	d, err := s.Get(ctx, name)
	if err != nil {
		respond(w, nil, err)
		return
	}
	parts := strings.Split(path, "/")
	part := func(i int) string {
		if i < len(parts) {
			return parts[i]
		}
		return ""
	}
	fail := func(err error) { respond(w, nil, err) }
	switch {
	case r.Method == http.MethodGet && path == "definitions":
		all := d.Definitions()
		all = slices.DeleteFunc(all, func(definition Definition) bool { return !access.reads(definition.Collection) })
		commands := slices.DeleteFunc(d.Commands(), func(c Command) bool { return !access.runs(c.Name) })
		respond(w, map[string]any{"collections": all, "commands": commands}, nil)
	case r.Method == http.MethodGet && (parts[0] == "records" || parts[0] == "history" || parts[0] == "sum") && len(parts) >= 2:
		collection := part(1)
		if !access.reads(collection) {
			fail(notAllowed(collection))
			return
		}
		if len(parts) == 3 && parts[0] != "sum" {
			if parts[0] == "history" {
				past, err := d.History(ctx, collection, part(2))
				respond(w, map[string]any{"history": past}, err)
				return
			}
			record, err := d.Get(ctx, collection, part(2))
			respond(w, record, err)
			return
		}
		opts, err := listOptions(r)
		if err != nil {
			fail(err)
			return
		}
		if parts[0] == "sum" {
			var by []string
			if raw := r.URL.Query().Get("by"); raw != "" {
				by = strings.Split(raw, ",")
			}
			groups, err := d.Sum(ctx, collection, r.URL.Query().Get("field"), by, opts)
			respond(w, map[string]any{"groups": groups}, err)
			return
		}
		page, err := d.List(ctx, collection, opts)
		respond(w, page, err)
	case r.Method == http.MethodPost && path == "records":
		var in struct {
			Changes []Mutation `json:"changes"`
		}
		if err := decode(w, r, &in); err != nil {
			fail(err)
			return
		}
		for _, change := range in.Changes {
			if !access.writes(change.Collection) {
				fail(notAllowed(change.Collection))
				return
			}
		}
		results, err := d.Write(ctx, access.Author, in.Changes)
		respond(w, map[string]any{"results": results}, err)
	case r.Method == http.MethodPost && parts[0] == "commands" && len(parts) == 2:
		if !access.runs(part(1)) {
			fail(notAllowed(part(1)))
			return
		}
		var in struct {
			Once  string          `json:"once"`
			Input json.RawMessage `json:"input"`
		}
		if err := decode(w, r, &in); err != nil {
			fail(err)
			return
		}
		output, err := d.Run(ctx, access.Author, in.Once, part(1), in.Input)
		respond(w, map[string]any{"output": output}, err)
	case r.Method == http.MethodPost && path == "files":
		if !access.All && len(access.Write) == 0 {
			fail(notAllowed("files"))
			return
		}
		mediaType := r.Header.Get("Content-Type")
		if mediaType == "" {
			mediaType = "application/octet-stream"
		}
		file, err := d.SaveFile(ctx, r.URL.Query().Get("name"), mediaType, http.MaxBytesReader(w, r.Body, MaxFileBytes+1))
		respond(w, file, err)
	case r.Method == http.MethodGet && parts[0] == "files" && len(parts) == 2:
		d.ServeFile(w, r, part(1))
	default:
		http.NotFound(w, r)
	}
}

// ServeFile sends a kept file. It never runs in Kami's own address.
func (d *Database) ServeFile(w http.ResponseWriter, r *http.Request, number string) {
	content, file, err := d.OpenFile(r.Context(), number)
	if err != nil {
		respond(w, nil, err)
		return
	}
	defer content.Close()
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	h := w.Header()
	h.Set("Content-Type", file.Mime)
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": file.Name}))
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	h.Set("ETag", `"`+file.File+`"`)
	if file.Mime != "application/pdf" && !strings.HasPrefix(file.Mime, "image/") || file.Mime == "image/svg+xml" {
		h.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	}
	http.ServeContent(w, r, file.Name, clock.Now(), content)
}

// ReadFile gives the whole content, for an attachment.
func (d *Database) ReadFile(ctx context.Context, number string) ([]byte, File, error) {
	content, file, err := d.OpenFile(ctx, number)
	if err != nil {
		return nil, file, err
	}
	defer content.Close()
	raw, err := io.ReadAll(content)
	return raw, file, err
}

// Handler is for the owner's own clients, behind the Host's authentication.
func (s *Store) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rest := strings.Trim(strings.TrimPrefix(r.URL.Path, Path), "/")
		if rest == "" {
			names, err := s.Names()
			respond(w, map[string]any{"databases": names}, err)
			return
		}
		name, path, _ := strings.Cut(rest, "/")
		s.Serve(w, r, name, path, Access{All: true, Author: Author{Kind: "owner"}})
	})
}
