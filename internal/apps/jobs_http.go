package apps

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"

	"kami/internal/kamitools"
)

func (s *JobService) session(secret string) (JobProcess, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	process, ok := s.sessions[secret]
	return process, ok
}

// SocketHandler serves the running jobs, on a socket that only they can reach. The
// secret of a run says which App it belongs to; a script cannot name another one.
//
//	/app/records…, /app/linked…, /app/shared…, /app/fetch, /app/ask, /app/tile   as below /v1/apps/{id} for a page
//	/tools, /tools/call                   Kami's tools, also for `kami tools call`
func (s *JobService) SocketHandler() http.Handler {
	own := http.NewServeMux()
	own.Handle("POST /v1/apps/{id}/fetch", s.options.Fetch.Handler())
	own.Handle("POST /v1/apps/{id}/ask", s.options.Ask.Handler())
	own.Handle("/", s.store.Handler())
	tools := kamitools.NewHandler(func(ctx context.Context, secret string) (kamitools.Session, error) {
		process, ok := s.session(secret)
		if !ok {
			return kamitools.Session{}, errors.New("this job is not running")
		}
		available, err := s.options.Tools(ctx, process)
		return kamitools.Session{Tools: available, Whole: true}, err
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, app := strings.CutPrefix(r.URL.EscapedPath(), "/app/")
		if !app {
			tools.ServeHTTP(w, r)
			return
		}
		process, ok := s.session(r.Header.Get(kamitools.SessionHeader))
		if !ok {
			http.Error(w, "this job is not running", http.StatusUnauthorized)
			return
		}
		switch first, _, _ := strings.Cut(path, "/"); first {
		case "records", "linked", "shared", "fetch", "ask", "tile":
		default:
			http.NotFound(w, r)
			return
		}
		path = "/v1/apps/" + process.App + "/" + path
		plain, err := url.PathUnescape(path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		inner := r.Clone(context.WithValue(r.Context(), jobRequest{}, true))
		inner.URL.Path, inner.URL.RawPath = plain, path
		own.ServeHTTP(w, inner)
	})
}

// Handler is for the owner's own clients and must sit behind the Host's authentication.
//
//	GET  /v1/apps/{id}/jobs
//	GET  /v1/apps/{id}/tools?chat=    Kami's tools for the App's page
//	POST /v1/apps/{id}/tools/call     {name, arguments, chat}
//
// The client adds the chat in which it shows the page; the page cannot choose it.
func (s *JobService) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/apps/{id}/jobs", func(w http.ResponseWriter, r *http.Request) {
		jobs, err := s.store.Jobs(r.Context(), r.PathValue("id"))
		respond(w, map[string]any{"jobs": jobs}, err)
	})
	mux.HandleFunc("GET /v1/apps/{id}/tools", func(w http.ResponseWriter, r *http.Request) {
		s.forPage(w, r, r.URL.Query().Get("chat"), func(_ context.Context, session kamitools.Session) any { return session.Specs() })
	})
	mux.HandleFunc("POST /v1/apps/{id}/tools/call", func(w http.ResponseWriter, r *http.Request) {
		var call struct {
			kamitools.Call
			Chat string `json:"chat"`
		}
		if err := decode(w, r, &call); err != nil {
			respond(w, nil, err)
			return
		}
		s.forPage(w, r, call.Chat, func(ctx context.Context, session kamitools.Session) any { return session.Execute(ctx, call.Call) })
	})
	return mux
}

// forPage gives use the tools of an App's page. All calls from one chat share a session,
// because a tool that one of them loads must be there for the next.
func (s *JobService) forPage(w http.ResponseWriter, r *http.Request, chat string, use func(context.Context, kamitools.Session) any) {
	app, err := s.store.Get(r.Context(), r.PathValue("id"))
	if err != nil {
		respond(w, nil, err)
		return
	}
	temporary, err := os.MkdirTemp("", "kami-page-")
	if err != nil {
		respond(w, nil, err)
		return
	}
	defer removeTemporary(temporary)
	ctx, cancel := context.WithTimeout(r.Context(), s.limit)
	defer cancel()
	available, err := s.options.Tools(ctx, JobProcess{App: app.ID, Chat: chat, Temporary: temporary, Session: PageSession(app.ID, chat)})
	if err != nil {
		respond(w, nil, err)
		return
	}
	respond(w, use(ctx, kamitools.Session{Tools: available, Whole: true}), nil)
}

// PageSession is the session of an App's page in a chat.
func PageSession(app, chat string) string { return "app-" + app + "-" + chat }
