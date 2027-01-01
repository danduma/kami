package controller

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/google/uuid"
)

type WebOptions struct {
	Files fs.FS
	// Changed is the version of Kami in which the owner changed the pages, if there is one.
	Changed string
	// Phone has the pages of the phone app, which come with them, or nothing.
	Phone fs.FS
}

// interfacePath tells the desktop and phone apps whether to offer the pages of this Controller instead of
// its own. It needs no sign-in and no running Host, since the app asks before there is either.
const interfacePath = "/v1/interface"

// phonePages are the pages that the phone app opens instead of its own, as
// mobile/scripts/export-pages.cjs describes them.
type phonePages struct {
	Version string `json:"version"`
	Native  string `json:"native"`
	Files   []struct {
		Path   string `json:"path"`
		SHA256 string `json:"sha256"`
		Size   int64  `json:"size"`
	} `json:"files"`
}

const phonePlatform = "android"

func (o WebOptions) phonePages() *phonePages {
	if o.Phone == nil {
		return nil
	}
	data, err := fs.ReadFile(o.Phone, phonePlatform+".json")
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	var pages phonePages
	if err == nil {
		err = json.Unmarshal(data, &pages)
	}
	if err != nil {
		slog.Error("the pages for the phone app cannot be read", "error", err)
		return nil
	}
	return &pages
}

// serveInterface answers what the apps ask for before there is a sign-in: which pages the owner
// changed, and the files of those for the phone.
func (o WebOptions) serveInterface(w http.ResponseWriter, r *http.Request, phone *phonePages) bool {
	if r.Method != http.MethodGet {
		return false
	}
	if r.URL.Path == interfacePath {
		answer := map[string]any{"changed": o.Changed}
		if phone != nil {
			answer["phone"] = map[string]any{phonePlatform: phone}
		}
		writeJSON(w, http.StatusOK, answer)
		return true
	}
	name, ok := strings.CutPrefix(r.URL.Path, interfacePath+"/phone/"+phonePlatform+"/")
	if !ok || phone == nil {
		return false
	}
	for _, file := range phone.Files {
		if file.Path != name {
			continue
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-cache")
		content, err := o.Phone.Open(phonePlatform + "/" + name)
		if err != nil {
			http.Error(w, "The pages for the phone app are not available", http.StatusServiceUnavailable)
			return true
		}
		defer content.Close()
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			_, _ = io.Copy(w, content)
			return true
		}
		w.Header().Set("Content-Encoding", "gzip") // Its script is several megabytes.
		out := gzip.NewWriter(w)
		_, _ = io.Copy(out, content)
		_ = out.Close()
		return true
	}
	return false
}

// webPages are the client routes without an ID. Keep them in step with
// frontend/src/navigation/routes.ts so that refreshing a page reopens it.
var webPages = map[string]bool{
	"/": true, "/apps": true, "/documents": true, "/tasks": true, "/memory": true, "/plugins": true,
	"/feed": true, "/ideas": true, "/goals": true, "/library": true, "/settings/personality": true,
	"/settings/models": true, "/settings/web-search": true, "/settings/image-generation": true,
	"/settings/proactive": true, "/settings/companion": true, "/settings/speech": true,
	"/settings/connections": true, "/settings/channels": true, "/settings/agents": true,
	"/settings/phone": true, "/settings/language": true, "/settings/changes": true,
}

// webRootFiles have stable names, so browsers must revalidate them.
var webRootFiles = map[string]bool{
	"/theme-init.js": true, "/manifest.webmanifest": true, "/icon-192.png": true, "/icon-512.png": true,
}

func serveWeb(w http.ResponseWriter, r *http.Request, files fs.FS) bool {
	if files == nil || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		return false
	}
	if strings.HasPrefix(r.URL.Path, "/assets/") || webRootFiles[r.URL.Path] {
		name := strings.TrimPrefix(r.URL.Path, "/")
		info, err := fs.Stat(files, name)
		if err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return true
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if name == "manifest.webmanifest" {
			w.Header().Set("Content-Type", "application/manifest+json")
		}
		if name == "assets/licenses.txt" || webRootFiles[r.URL.Path] {
			w.Header().Set("Cache-Control", "no-cache")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		if r.Header.Get("Range") == "" && info.Size() >= worthCompressing && acceptsGzip(r) {
			w.Header().Add("Vary", "Accept-Encoding")
			if kind, _, _ := mime.ParseMediaType(mime.TypeByExtension(path.Ext(name))); r.Method == http.MethodGet && compressed[kind] {
				sendPacked(w, files, name)
				return true
			}
		}
		http.FileServerFS(files).ServeHTTP(w, r)
		return true
	}
	page := "index.html"
	if r.URL.Path == "/document-editor" { // For the phone, which gives it the text.
		page = "document-editor.html"
	} else if !webPages[r.URL.Path] {
		id, chat := strings.CutPrefix(r.URL.Path, "/chat/")
		if appID, app := strings.CutPrefix(r.URL.Path, "/apps/"); app {
			id, chat = appID, true
		}
		if !chat || len(id) != 36 || uuid.Validate(id) != nil {
			return false
		}
	}
	data, err := fs.ReadFile(files, page)
	if err != nil {
		http.Error(w, "Web UI assets unavailable", http.StatusServiceUnavailable)
		return true
	}
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// srcdoc App frames inherit this policy as well as their own scoped policy.
	// Permit their local resources and execution here; frame isolation and the
	// scoped SDK, rather than restrictions on in-memory buffers, contain apps.
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
	http.ServeContent(w, r, page, time.Time{}, bytes.NewReader(data))
	return true
}

// sendPacked sends a file of the pages about four times smaller. They are text, and the browser can be far away.
func sendPacked(w http.ResponseWriter, files fs.FS, name string) {
	content, err := files.Open(name)
	if err != nil {
		http.Error(w, "Web UI assets unavailable", http.StatusServiceUnavailable)
		return
	}
	defer content.Close()
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
	}
	w.Header().Set("Content-Encoding", "gzip")
	out := gzip.NewWriter(w)
	_, _ = io.Copy(out, content)
	_ = out.Close()
}
