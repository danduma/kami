package keeper

import (
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// PageAddress is that of the recovery page in this container. Compose offers it only to the
// computer itself.
const PageAddress = ":8081"

//go:embed page
var pageFiles embed.FS

// The page has no scripts, so that it works in any browser and nothing on it can break.
var pages = template.Must(template.ParseFS(pageFiles, "page/page.html"))

var words = func() map[string]map[string]string {
	out := map[string]map[string]string{}
	for _, language := range []string{"en", "zh"} {
		data, err := pageFiles.ReadFile("page/" + language + ".json")
		words := map[string]string{}
		if err == nil {
			err = json.Unmarshal(data, &words)
		}
		if err != nil {
			panic(err)
		}
		out[language] = words
	}
	return out
}()

const (
	pageCookie = "kami-recovery"
	wrongPause = time.Second // between two attempts at the code, whoever makes them
)

// pageAccount is what the page says of one account.
type pageAccount struct {
	Name, Running, Phase, Reason string
	// Last is the version that worked before, and Newest the one that waits for Keep.
	Last, LastName, Waiting string
	Minutes                 int
	Factory, Stuck          bool
	Copies                  []pageCopy
}

type pageCopy struct {
	Name, When, Size string
	Newer            bool // the data that a restored copy replaced
}

func (s *Service) page() http.Handler {
	var attempts sync.Mutex
	mux := http.NewServeMux()
	show := func(w http.ResponseWriter, r *http.Request, status int, data map[string]any) {
		language := "en"
		if strings.HasPrefix(strings.ToLower(r.Header.Get("Accept-Language")), "zh") {
			language = "zh"
		}
		data["Language"], data["Words"] = language, words[language]
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(status)
		if err := pages.Execute(w, data); err != nil {
			slog.Error("recovery page", "error", err)
		}
	}
	known := func(r *http.Request) bool {
		cookie, err := r.Cookie(pageCookie)
		return err == nil && subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(pageKey(s.store.Read().Code))) == 1
	}
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		if !known(r) {
			show(w, r, http.StatusOK, map[string]any{"Wrong": r.URL.Query().Has("wrong")})
			return
		}
		accounts := s.pageAccounts()
		show(w, r, http.StatusOK, map[string]any{"Open": true, "Accounts": accounts, "Problem": r.URL.Query().Get("problem"),
			"Busy": slices.ContainsFunc(accounts, func(a pageAccount) bool { return a.Phase != "" && !a.Stuck })})
	})
	mux.HandleFunc("POST /open", func(w http.ResponseWriter, r *http.Request) {
		attempts.Lock()
		defer attempts.Unlock()
		code := strings.ToUpper(strings.NewReplacer(" ", "", "-", "").Replace(r.FormValue("code")))
		if subtle.ConstantTimeCompare([]byte(code), []byte(s.store.Read().Code)) != 1 {
			time.Sleep(wrongPause)
			http.Redirect(w, r, "/?wrong", http.StatusSeeOther)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: pageCookie, Value: pageKey(code), Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: 3600})
		http.Redirect(w, r, "/", http.StatusSeeOther)
	})
	mux.HandleFunc("POST /do", func(w http.ResponseWriter, r *http.Request) {
		if !known(r) {
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		account, name := r.FormValue("account"), r.FormValue("name")
		a := s.store.Read().Accounts[account]
		if a == nil {
			http.NotFound(w, r)
			return
		}
		var do func(context.Context) error
		switch r.FormValue("action") {
		case "last":
			do = func(ctx context.Context) error {
				if a.Waiting != nil {
					return s.Back(ctx, account, "you chose to go back")
				}
				return s.Choose(ctx, account, name, "you chose the version before", false)
			}
		case "factory":
			do = func(ctx context.Context) error {
				return s.Choose(ctx, account, Factory, "you chose the factory version", true)
			}
		case "restore":
			if !slices.ContainsFunc(s.at.copies(account), func(c copyFound) bool { return c.name == name }) {
				http.NotFound(w, r)
				return
			}
			do = func(ctx context.Context) error { return s.Restore(ctx, account, name) }
		case "keep":
			do = func(context.Context) error { return s.Keep(account, name) }
		default:
			http.NotFound(w, r)
			return
		}
		// Most of it takes longer than a browser waits. What can be said at once, is.
		ended := make(chan error, 1)
		go func() { ended <- do(context.Background()) }()
		problem := ""
		select {
		case err := <-ended:
			if err != nil {
				problem = "?problem=" + url.QueryEscape(err.Error())
			}
		case <-time.After(2 * time.Second):
			go func() {
				if err := <-ended; err != nil {
					slog.Error("recovery page", "account", account, "action", r.FormValue("action"), "error", err)
				}
			}()
		}
		http.Redirect(w, r, "/"+problem, http.StatusSeeOther)
	})
	return ofThisComputer(mux)
}

// pageKey is what the browser keeps, which is not the code.
func pageKey(code string) string {
	sum := sha256.Sum256([]byte("page\x00" + code))
	return hex.EncodeToString(sum[:])
}

// ofThisComputer refuses requests that a website sends, by its own name for this computer
// or from its own pages.
func ofThisComputer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if name, _, err := net.SplitHostPort(host); err == nil {
			host = name
		}
		address := net.ParseIP(strings.Trim(host, "[]"))
		if host != "localhost" && (address == nil || !address.IsLoopback()) {
			http.Error(w, "open this page as http://127.0.0.1", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); r.Method != http.MethodGet && origin != "http://"+r.Host {
			http.Error(w, "this did not come from the recovery page", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func (s *Service) pageAccounts() []pageAccount {
	state := s.store.Read()
	var out []pageAccount
	for name, a := range state.Accounts {
		running, _ := a.version(a.Running)
		one := pageAccount{Name: name, Running: running.Title, Factory: a.Running == Factory}
		if a.Running != Factory {
			one.Running = cmp.Or(running.Title, running.ID)
		}
		if a.Step != nil {
			one.Phase, one.Stuck = a.Step.Phase, a.Step.stuck()
		}
		if len(a.Events) > 0 {
			one.Reason = a.Events[len(a.Events)-1].Reason
		}
		if a.Waiting != nil {
			one.Waiting, one.Last = a.Running, a.Waiting.Before
			one.Minutes = max(1, int(a.Waiting.Until.Sub(s.now()).Minutes()))
		} else if one.Last = a.Kept; a.Kept == a.Running {
			one.Last = a.Earlier
		}
		if last, known := a.version(one.Last); known && last.ID != Factory {
			one.LastName = cmp.Or(last.Title, last.ID)
		} else if a.Waiting == nil {
			one.Last = "" // The factory version has a button of its own.
		}
		for _, found := range s.at.copies(name) {
			one.Copies = append(one.Copies, pageCopy{Name: found.name, When: found.made.UTC().Format("2006-01-02 15:04 UTC"), Size: fmt.Sprintf("%.1f GB", float64(found.bytes)/1e9), Newer: found.name == a.Newer})
		}
		out = append(out, one)
	}
	slices.SortFunc(out, func(a, b pageAccount) int { return cmp.Compare(a.Name, b.Name) })
	return out
}

type copyFound struct {
	name  string
	made  time.Time
	bytes int64
}

// copies are the finished ones of an account's data, the newest first.
func (i *installation) copies(account string) []copyFound {
	folder := filepath.Join(i.folder, copiesFolder, account)
	entries, err := os.ReadDir(folder)
	if err != nil {
		return nil
	}
	var out []copyFound
	for _, entry := range entries {
		name, ofHost := strings.CutSuffix(entry.Name(), "-"+roleHost)
		data, err := os.ReadFile(filepath.Join(folder, entry.Name(), copyRecord))
		var record CopyRecord
		if ofHost && err == nil && json.Unmarshal(data, &record) == nil {
			out = append(out, copyFound{name: name, made: record.Made, bytes: record.Bytes})
		}
	}
	slices.Reverse(out)
	return out
}
