package apps

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"kami/internal/approvals"
)

// A link lets one App use collections of another. The Host answers each request, so the
// data stays with the App it belongs to. Data that many Apps need belongs into a shared
// database instead, because a link ends with the other App.

const linkApproval = "app.link"

// The codes are for the page, which can show each of them in its own words.
var (
	ErrNotLinked      = errors.New("app_not_linked")       // Never made, or taken away.
	ErrLinkOff        = errors.New("app_link_off")         // The owner switched it off.
	ErrLinkedAppGone  = errors.New("linked_app_gone")      // The other App was deleted.
	ErrLinkCollection = errors.New("app_link_not_shared")  // This collection is not in the link.
	ErrLinkReadOnly   = errors.New("app_link_read_only")   // The link is there to read.
	ErrLinkUnknownApp = errors.New("app_link_unknown_app") // No App, or more than one, has this title.
	errLinkName       = fmt.Errorf("%w: a link needs a short name of small letters, digits and dashes", ErrInvalid)
	linkName          = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
)

// Link is what App may use of Target. Its code calls the link by Name.
type Link struct {
	App         string   `json:"app"`
	AppTitle    string   `json:"appTitle"`
	Name        string   `json:"name"`
	Target      string   `json:"target"`
	TargetTitle string   `json:"targetTitle"`
	Collections []string `json:"collections"`
	Write       bool     `json:"write"` // Also add and change records, never delete them.
	On          bool     `json:"on"`
	Gone        bool     `json:"gone,omitempty"` // The other App was deleted.
}

// Links are those of one App in both directions.
type Links struct {
	Uses   []Link `json:"uses"`
	UsedBy []Link `json:"usedBy"`
}

// LinkRequest is a link that somebody wants. Target is an ID or a title.
type LinkRequest struct {
	App         string   `json:"app"`
	Name        string   `json:"name"`
	Target      string   `json:"target"`
	Collections []string `json:"collections"`
	Write       bool     `json:"write,omitempty"`
}

// LinkResult is a link that was made, or the card that asks for it.
type LinkResult struct {
	Link     *Link              `json:"link,omitempty"`
	Pending  bool               `json:"pending,omitempty"`
	Approval *approvals.Request `json:"approval,omitempty"`
}

const linkSQL = `SELECT l.app_id,a.title,l.name,l.target,COALESCE(t.title,l.target_title),l.collections,l.can_write,l.is_on,t.id IS NULL
 FROM app_links l JOIN apps a ON a.id=l.app_id LEFT JOIN apps t ON t.id=l.target `

func scanLink(row interface{ Scan(...any) error }) (Link, error) {
	var link Link
	var collections string
	err := row.Scan(&link.App, &link.AppTitle, &link.Name, &link.Target, &link.TargetTitle, &collections, &link.Write, &link.On, &link.Gone)
	if err == nil {
		err = json.Unmarshal([]byte(collections), &link.Collections)
	}
	return link, err
}

func (s *Store) Links(ctx context.Context, id string) (Links, error) {
	links := Links{Uses: []Link{}, UsedBy: []Link{}}
	if _, err := s.Get(ctx, id); err != nil {
		return links, err
	}
	rows, err := s.db.QueryContext(ctx, linkSQL+"WHERE l.app_id=? OR l.target=? ORDER BY a.title COLLATE NOCASE,l.name", id, id)
	if err != nil {
		return links, err
	}
	defer rows.Close()
	for rows.Next() {
		link, err := scanLink(rows)
		if err != nil {
			return links, err
		}
		if link.App == id {
			links.Uses = append(links.Uses, link)
		} else {
			links.UsedBy = append(links.UsedBy, link)
		}
	}
	return links, rows.Err()
}

func (s *Store) link(ctx context.Context, id, name string) (Link, error) {
	link, err := scanLink(s.db.QueryRowContext(ctx, linkSQL+"WHERE l.app_id=? AND l.name=?", id, name))
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotLinked
	}
	return link, err
}

// usable is the link if the App may use this collection through it now.
func (s *Store) usable(ctx context.Context, id, name, collection string) (Link, error) {
	link, err := s.link(ctx, id, name)
	switch {
	case err != nil:
		return link, err
	case link.Gone:
		return link, ErrLinkedAppGone
	case !link.On:
		return link, ErrLinkOff
	case !slices.Contains(link.Collections, collection):
		return link, ErrLinkCollection
	}
	return link, nil
}

// appNamed finds an App by its ID or its title. An App asks by title, because it cannot know the ID.
func (s *Store) appNamed(ctx context.Context, name string) (App, error) {
	if validID(name) {
		return s.Get(ctx, name)
	}
	all, err := s.List(ctx)
	if err != nil {
		return App{}, err
	}
	var found []App
	for _, app := range all {
		if strings.EqualFold(strings.TrimSpace(app.Title), strings.TrimSpace(name)) {
			found = append(found, app)
		}
	}
	if len(found) != 1 {
		return App{}, ErrLinkUnknownApp
	}
	return found[0], nil
}

// checkLink fills in what a request leaves open and gives both Apps.
func (s *Store) checkLink(ctx context.Context, want LinkRequest) (LinkRequest, App, App, error) {
	if !linkName.MatchString(want.Name) {
		return want, App{}, App{}, errLinkName
	}
	collections := []string{}
	for _, name := range want.Collections {
		if name = strings.TrimSpace(name); name != "" && len(name) <= 200 && !slices.Contains(collections, name) {
			collections = append(collections, name)
		}
	}
	if len(collections) == 0 {
		return want, App{}, App{}, fmt.Errorf("%w: a link names the collections it is about", ErrInvalid)
	}
	slices.Sort(collections)
	want.Collections = collections
	app, err := s.Get(ctx, want.App)
	if err != nil {
		return want, App{}, App{}, err
	}
	target, err := s.appNamed(ctx, want.Target)
	if err == nil && target.ID == app.ID {
		err = fmt.Errorf("%w: an App has its own records already", ErrInvalid)
	}
	want.Target = target.ID
	return want, app, target, err
}

// SaveLink makes a link or replaces the one of this name, and switches it on.
func (s *Store) SaveLink(ctx context.Context, want LinkRequest) (Link, error) {
	want, _, target, err := s.checkLink(ctx, want)
	if err != nil {
		return Link{}, err
	}
	collections, err := json.Marshal(want.Collections)
	if err != nil {
		return Link{}, err
	}
	_, err = s.db.ExecContext(context.WithoutCancel(ctx), `INSERT INTO app_links(app_id,name,target,target_title,collections,can_write,is_on)
 VALUES(?,?,?,?,?,?,1) ON CONFLICT(app_id,name) DO UPDATE SET target=excluded.target,target_title=excluded.target_title,
 collections=excluded.collections,can_write=excluded.can_write,is_on=1`, want.App, want.Name, target.ID, target.Title, string(collections), want.Write)
	if err != nil {
		return Link{}, err
	}
	s.linksChanged()
	return s.link(ctx, want.App, want.Name)
}

// ConnectApps makes a link at once if somebody of the owner's asks and both Apps are the
// owner's. An App that asks by itself, or one from the market, waits for a card.
func (s *Store) ConnectApps(ctx context.Context, want LinkRequest, origin approvals.Origin, byOwner bool) (LinkResult, error) {
	want, app, target, err := s.checkLink(ctx, want)
	if err != nil {
		return LinkResult{}, err
	}
	if is, err := s.link(ctx, app.ID, want.Name); err == nil && is.On && is.Target == target.ID && (is.Write || !want.Write) && containsAll(is.Collections, want.Collections) {
		return LinkResult{Link: &is}, nil
	}
	if byOwner && !app.Market {
		link, err := s.SaveLink(ctx, want)
		return LinkResult{Link: &link}, err
	}
	does := "read"
	if want.Write {
		does = "read, add to and change"
	}
	detail := fmt.Sprintf("App: %s\nWants to %s: %s\nOf the App: %s", app.Title, does, strings.Join(want.Collections, ", "), target.Title)
	if app.Market {
		detail += fmt.Sprintf("\n\n%s is from the market. It could pass on what it reads.", app.Title)
	}
	asked, err := s.askOwner(linkApproval, origin, fmt.Sprintf("May %q use data of %q?", app.Title, target.Title), detail, want)
	return LinkResult{Pending: asked.Pending, Approval: asked.Approval}, err
}

func containsAll(have, want []string) bool {
	return !slices.ContainsFunc(want, func(name string) bool { return !slices.Contains(have, name) })
}

func (s *Store) linkAllowed(ctx context.Context, r approvals.Request) (string, error) {
	var want LinkRequest
	err := json.Unmarshal(r.Payload, &want)
	if err == nil {
		_, err = s.SaveLink(ctx, want)
	}
	if err != nil {
		return "", errors.Join(approvals.ErrNotMade, err)
	}
	return "The Apps are connected.", nil
}

// SwitchLink turns a link on or off and lets the owner change whether it may write.
func (s *Store) SwitchLink(ctx context.Context, id, name string, on, write bool) error {
	return s.changeLink(ctx, "UPDATE app_links SET is_on=?,can_write=? WHERE app_id=? AND name=?", on, write, id, name)
}

func (s *Store) RemoveLink(ctx context.Context, id, name string) error {
	return s.changeLink(ctx, "DELETE FROM app_links WHERE app_id=? AND name=?", id, name)
}

func (s *Store) changeLink(ctx context.Context, query string, args ...any) error {
	result, err := s.db.ExecContext(context.WithoutCancel(ctx), query, args...)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return errors.Join(err, ErrNotFound)
	}
	s.linksChanged()
	return nil
}

// linksChanged asks clients to read again, so that an open page sees or loses the data now.
func (s *Store) linksChanged() {
	s.changeMu.Lock()
	defer s.changeMu.Unlock()
	s.emit(Change{})
}

func (s *Store) LinkedRecord(ctx context.Context, id, name, collection, key string) (Record, error) {
	link, err := s.usable(ctx, id, name, collection)
	if err != nil {
		return Record{}, err
	}
	return s.GetRecord(ctx, link.Target, collection, key)
}

// LinkedRecords also gives the other App's ID, so that a client knows whose changes concern the page.
func (s *Store) LinkedRecords(ctx context.Context, id, name, collection string, opts RecordListOptions) (string, []Record, error) {
	link, err := s.usable(ctx, id, name, collection)
	if err != nil {
		return "", nil, err
	}
	records, err := s.ListRecords(ctx, link.Target, collection, opts)
	return link.Target, records, err
}

func (s *Store) WriteLinked(ctx context.Context, id, name string, batch []RecordMutation) (RecordBatchResult, error) {
	var link Link
	for _, change := range batch {
		var err error
		if link, err = s.usable(ctx, id, name, change.Collection); err != nil {
			return RecordBatchResult{}, err
		}
		if !link.Write || change.Operation == "delete" {
			return RecordBatchResult{}, ErrLinkReadOnly
		}
	}
	if len(batch) == 0 {
		return RecordBatchResult{Results: []RecordResult{}}, nil
	}
	results, err := s.WriteRecords(ctx, link.Target, batch)
	return RecordBatchResult{Results: results}, err
}

// linkRoutes has two halves. The routes below /links are for the owner's own clients; neither
// the page bridge nor the socket of the jobs offers them. Those below /linked are for the App.
func (s *Store) linkRoutes(mux *http.ServeMux) {
	all := func(w http.ResponseWriter, r *http.Request, err error) {
		if err != nil {
			respond(w, nil, err)
			return
		}
		links, err := s.Links(r.Context(), r.PathValue("id"))
		respond(w, links, err)
	}
	mux.HandleFunc("GET /v1/apps/{id}/links", func(w http.ResponseWriter, r *http.Request) { all(w, r, nil) })
	mux.HandleFunc("PUT /v1/apps/{id}/links/{name}", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			On    bool `json:"on"`
			Write bool `json:"write"`
		}
		err := decode(w, r, &in)
		if err == nil {
			err = s.SwitchLink(r.Context(), r.PathValue("id"), r.PathValue("name"), in.On, in.Write)
		}
		all(w, r, err)
	})
	mux.HandleFunc("DELETE /v1/apps/{id}/links/{name}", func(w http.ResponseWriter, r *http.Request) {
		all(w, r, s.RemoveLink(r.Context(), r.PathValue("id"), r.PathValue("name")))
	})

	mux.HandleFunc("POST /v1/apps/{id}/linked/{name}/connect", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			App         string   `json:"app"`
			Collections []string `json:"collections"`
			Write       bool     `json:"write"`
		}
		if err := decode(w, r, &in); err != nil {
			respond(w, nil, err)
			return
		}
		result, err := s.ConnectApps(r.Context(), LinkRequest{App: r.PathValue("id"), Name: r.PathValue("name"), Target: in.App, Collections: in.Collections, Write: in.Write}, s.pageOrigin(), false)
		respond(w, result, err)
	})
	mux.HandleFunc("GET /v1/apps/{id}/linked/{name}/records/{collection}", func(w http.ResponseWriter, r *http.Request) {
		opts, err := recordListOptions(r)
		if err != nil {
			respond(w, nil, err)
			return
		}
		source, records, err := s.LinkedRecords(r.Context(), r.PathValue("id"), r.PathValue("name"), r.PathValue("collection"), opts)
		respond(w, map[string]any{"source": source, "records": records}, err)
	})
	mux.HandleFunc("GET /v1/apps/{id}/linked/{name}/records/{collection}/{record}", func(w http.ResponseWriter, r *http.Request) {
		record, err := s.LinkedRecord(r.Context(), r.PathValue("id"), r.PathValue("name"), r.PathValue("collection"), r.PathValue("record"))
		respond(w, record, err)
	})
	mux.HandleFunc("POST /v1/apps/{id}/linked/{name}/records", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Changes []RecordMutation `json:"changes"`
		}
		err := decodeLimit(w, r, &in, MaxRecordsBytes)
		if err != nil || in.Changes == nil {
			respond(w, nil, ErrInvalid)
			return
		}
		result, err := s.WriteLinked(r.Context(), r.PathValue("id"), r.PathValue("name"), in.Changes)
		respond(w, result, err)
	})
}
