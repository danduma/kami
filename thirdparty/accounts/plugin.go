package accounts

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Description is the file connector.json of a plugin: everything about a service that
// can be said without code. What it leaves out is done by the plugin's program.
type Description struct {
	Kami      int      `json:"kami"` // Version of this format.
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Version   string   `json:"version"`
	Publisher string   `json:"publisher"`
	Category  string   `json:"category"`
	About     string   `json:"about"`
	Help      string   `json:"help"`
	Steps     []string `json:"steps"`
	Fields    []Field  `json:"fields"`

	Hosts []string `json:"hosts"`
	// Local lets the owner enter a server of their own in the field "site", also with a port
	// and without encryption, as in http://192.168.1.20:8069.
	Local  bool              `json:"local"`
	Header map[string]string `json:"header"`
	// Sign are headers that carry the sign-in, where that is not "Authorization: Bearer
	// {token}". They name fields as {id}, and {basic:user:password} makes HTTP Basic.
	Sign map[string]string `json:"sign"`
	// TokenQuery names the parameter that carries the token, for a service that does not
	// take it from the Authorization header.
	TokenQuery string `json:"tokenQuery"`
	// TokenJSON names the member of a request's JSON that carries the token.
	TokenJSON string `json:"tokenJSON"`
	// Signed is a token that Kami signs for each request. Headers name it as {jwt}.
	Signed   *Signed  `json:"signed"`
	Guide    string   `json:"guide"`
	Reads    []string `json:"reads"`
	GraphQL  string   `json:"graphql"`
	SafeGets []string `json:"safeGets"`
	// ReadsIf are POST requests that only look something up when a member of their JSON
	// has one of these values, for a service with one address for everything.
	ReadsIf []ReadsIf `json:"readsIf"`
	// MethodParameter is a parameter with which a request can replace its own method.
	MethodParameter string `json:"methodParameter"`
	Undo            []struct {
		Method string `json:"method"`
		Path   string `json:"path"`
	} `json:"undo"`
	OAuth *struct {
		Authorize      string            `json:"authorize"`
		Token          string            `json:"token"`
		Redirect       string            `json:"redirect"`
		Read           []string          `json:"read"`
		Write          []string          `json:"write"`
		Extra          map[string]string `json:"extra"`
		SecretOptional bool              `json:"secretOptional"`
		Basic          bool              `json:"basic"`
		Keep           map[string]string `json:"keep"`
		Visit          *Visit            `json:"visit"`
	} `json:"oauth"`
	Session *SessionForm `json:"session"`
	Sources []Source     `json:"sources"`
	// Minutes is the least time between two looks at a source, for a service that allows few.
	Minutes int       `json:"minutes"`
	Post    *PostForm `json:"post"`
	Actions []Action  `json:"actions"`
}

// ReadsIf names a member with dots, and a place in a list with its number: params.args.4.
type ReadsIf struct {
	Path   string   `json:"path"`
	Member string   `json:"member"`
	Values []string `json:"values"`
}

func (r ReadsIf) matches(address string, body []byte) bool {
	if ok, _ := path.Match(r.Path, address); !ok {
		return false
	}
	var value any
	if json.Unmarshal(body, &value) != nil {
		return false
	}
	text, ok := member(value, r.Member).(string)
	return ok && slices.Contains(r.Values, text)
}

// member finds a part of a JSON value by its names with dots between them.
func member(value any, name string) any {
	if whole, ok := value.(map[string]any); ok {
		if v, ok := whole[name]; ok || name == "" {
			return v
		}
	}
	for _, part := range strings.Split(name, ".") {
		switch v := value.(type) {
		case map[string]any:
			value = v[part]
		case []any:
			i, err := strconv.Atoi(part)
			if err != nil || i < 0 || i >= len(v) {
				return nil
			}
			value = v[i]
		default:
			return nil
		}
	}
	return value
}

var formPart = regexp.MustCompile(`\{(?:(basic|base64):)?([a-zA-Z0-9_.-]+)(?::([a-zA-Z0-9_-]+))?\}`)

// fill puts values where a text names them. {basic:user:password} makes HTTP Basic and
// {base64:id} reads what is encoded in a value. A name that has no value stays as it is.
func fill(text string, value func(string) (string, bool)) string {
	return formPart.ReplaceAllStringFunc(text, func(part string) string {
		found := formPart.FindStringSubmatch(part)
		one, ok := value(found[2])
		switch {
		case !ok || found[3] != "" && found[1] != "basic":
			return part
		case found[1] == "basic":
			other, _ := value(found[3])
			return "Basic " + base64.StdEncoding.EncodeToString([]byte(one+":"+other))
		case found[1] == "base64":
			data, err := base64.StdEncoding.DecodeString(strings.Join(strings.Fields(one), ""))
			if err != nil {
				return part
			}
			return strings.TrimSpace(string(data))
		}
		return one
	})
}

// signature fills the headers that carry the sign-in.
func signature(form map[string]string, signed *Signed) func(map[string]string, http.Header) {
	return func(values map[string]string, h http.Header) {
		for name, text := range form {
			h.Set(name, fill(text, func(name string) (string, bool) {
				if name == "jwt" && signed != nil {
					// A key that cannot be read was refused when the owner signed in.
					token, _ := signed.token(values, time.Now())
					return token, true
				}
				return values[name], true
			}))
		}
	}
}

// SessionForm says how the values that the owner entered become a token, and how that
// token is renewed. Only Kami makes these requests, so the program never sees a key.
type SessionForm struct {
	// Start signs in. Without it, the field "token" is the first token.
	Start *SessionRequest `json:"start"`
	Renew *SessionRequest `json:"renew"`
	// Access, Refresh and Expires name the members of the answers, as in data.token. Expires is in seconds.
	Access  string `json:"access"`
	Refresh string `json:"refresh"`
	Expires string `json:"expires"`
	// Seconds is how long a token lasts when the answer does not say so.
	Seconds int64 `json:"seconds"`
	// RenewBefore is how many seconds before its end a token is renewed.
	RenewBefore int64 `json:"renewBefore"`
	// Answer is "login" when the answer to Start is no JSON, but an address with a name and a
	// password. The token is then what HTTP Basic wants, and the host becomes the field "site".
	Answer string `json:"answer"`
}

// SessionRequest can name the owner's values as {id}, and the tokens as {access} and
// {refresh}. JSON can have lists and objects, and texts in them are filled too.
type SessionRequest struct {
	Method string            `json:"method"`
	URL    string            `json:"url"`
	Header map[string]string `json:"header"`
	JSON   map[string]any    `json:"json"`
	Form   map[string]string `json:"form"`
}

// Plugin says where a service comes from that is not built in.
type Plugin struct {
	Version   string `json:"version"`
	Publisher string `json:"publisher"`
	// Own says that it did not come with Kami.
	Own bool `json:"own,omitempty"`
	// Trust is what the owner should know before they connect one of their own.
	Trust []string `json:"trust,omitempty"`
	// Digest changes with every file of the plugin.
	Digest string `json:"-"`
}

var (
	pluginID  = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
	hostName  = regexp.MustCompile(`^(\{site\}|([a-z0-9-]+\.)+[a-z]{2,})$`)
	pluginsMu sync.RWMutex
	plugged   []Service
)

// ReadDescription checks a connector.json.
func ReadDescription(data []byte) (Description, error) {
	var d Description
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&d); err != nil {
		return d, err
	}
	switch {
	case d.Kami != 1:
		return d, errors.New(`"kami" has to be 1`)
	case !pluginID.MatchString(d.ID):
		return d, errors.New("the id has to be lower-case letters, digits and hyphens")
	case d.Name == "" || d.Publisher == "" || d.About == "":
		return d, errors.New("name, publisher and about are needed")
	case len(d.Hosts) == 0 && !d.Local:
		return d, errors.New("the hosts are missing")
	}
	for _, host := range d.Hosts {
		if !hostName.MatchString(host) {
			return d, fmt.Errorf("%q is not the name of a host", host)
		}
	}
	has := func(id string) bool { return slices.ContainsFunc(d.Fields, func(f Field) bool { return f.ID == id }) }
	if (d.Local || slices.Contains(d.Hosts, "{site}")) && !has("site") {
		return d, errors.New(`a server that the owner names needs a field "site"`)
	}
	if d.OAuth != nil {
		for _, field := range d.OAuth.Keep {
			if !has(field) {
				return d, fmt.Errorf("what the sign-in fills in needs a field %q", field)
			}
		}
		if v := d.OAuth.Visit; v != nil {
			for _, field := range v.Keep {
				if !has(field) {
					return d, fmt.Errorf("what the sign-in fills in needs a field %q", field)
				}
			}
			switch {
			case v.Open.URL == "" || v.Page == "":
				return d, errors.New(`"visit" needs "open" and the member "page" of its answer`)
			case v.Finish == nil || v.Access == "":
				return d, errors.New(`"visit" needs "finish" and the member "access" of its answer`)
			case v.Choose != nil && !has(v.Choose.Field):
				return d, fmt.Errorf("the choice needs a field %q", v.Choose.Field)
			}
		}
	}
	if d.Signed != nil && (!has(d.Signed.Key) || !has(d.Signed.KeyID)) {
		return d, errors.New(`"signed" needs fields for "key" and "keyId"`)
	}
	if d.Session != nil && d.Session.Answer != "" && (d.Session.Answer != "login" || !has("site")) {
		return d, errors.New(`the "answer" of a session can only be "login", with a field "site"`)
	}
	ids := map[string]bool{}
	for _, source := range d.Sources {
		if source.ID == "" || source.Name == "" || ids[source.ID] {
			return d, errors.New("every source needs an id of its own and a name")
		}
		ids[source.ID] = true
	}
	ids = map[string]bool{}
	for i := range d.Actions {
		if err := d.Actions[i].prepare(); err != nil {
			return d, err
		}
		if ids[d.Actions[i].ID] {
			return d, fmt.Errorf("there are two actions %q", d.Actions[i].ID)
		}
		ids[d.Actions[i].ID] = true
	}
	return d, nil
}

// Service makes a service from a description. run calls the plugin's program.
func (d Description) Service(run RunProgram) Service {
	s := Service{ID: d.ID, Name: d.Name, Category: d.Category, About: d.About, Fields: d.Fields, Steps: d.Steps, Help: d.Help,
		Hosts: d.Hosts, Header: d.Header, Guide: d.Guide, Reads: d.Reads, GraphQL: d.GraphQL, readsIf: d.ReadsIf, SafeGets: d.SafeGets,
		Plugin: &Plugin{Version: d.Version, Publisher: d.Publisher}, Local: d.Local, Actions: d.Actions, Session: d.Session, tokenQuery: d.TokenQuery, tokenJSON: d.TokenJSON, signed: d.Signed, methodParameter: d.MethodParameter}
	s.Every = time.Duration(d.Minutes) * time.Minute
	if d.Sign != nil {
		s.Sign = signature(d.Sign, d.Signed)
	}
	if d.OAuth != nil {
		s.OAuth = &OAuth{Authorize: d.OAuth.Authorize, Token: d.OAuth.Token, Redirect: d.OAuth.Redirect, Read: d.OAuth.Read, Write: d.OAuth.Write, Extra: d.OAuth.Extra, SecretOptional: d.OAuth.SecretOptional, Basic: d.OAuth.Basic, Keep: d.OAuth.Keep, Visit: d.OAuth.Visit}
	}
	for _, change := range d.Undo {
		s.Undo = append(s.Undo, Change{Method: change.Method, Path: change.Path})
	}
	p := program{run}
	for _, source := range d.Sources {
		source.List = func(ctx context.Context, c *Client, emit func(Item) error) error {
			return p.list(ctx, c, source.ID, emit)
		}
		s.Sources = append(s.Sources, source)
	}
	s.act = p.act
	s.Profile = p.profile
	s.Whoami = func(ctx context.Context, c *Client) (string, error) {
		profile, err := p.profile(ctx, c)
		if profile.Handle != "" {
			return profile.Handle, err
		}
		return profile.Name, err
	}
	if d.Post != nil {
		s.Poster = &Poster{Form: *d.Post, publish: p.publish, find: p.find}
	}
	return s
}

// Plug adds the service of a plugin, or replaces its earlier version.
func Plug(s Service) error {
	if slices.ContainsFunc(Catalog, func(b Service) bool { return b.ID == s.ID }) {
		return fmt.Errorf("%s is built in", s.ID)
	}
	pluginsMu.Lock()
	defer pluginsMu.Unlock()
	next := slices.DeleteFunc(slices.Clone(plugged), func(p Service) bool { return p.ID == s.ID })
	plugged = append(next, s)
	return nil
}

// All lists the built-in services and then those of plugins.
func All() []Service {
	pluginsMu.RLock()
	defer pluginsMu.RUnlock()
	return append(slices.Clone(Catalog), plugged...)
}

func Find(id string) (Service, bool) {
	for _, s := range All() {
		if s.ID == id {
			return s, true
		}
	}
	return Service{}, false
}

// Begin signs in with the values that the owner entered.
func (s Service) Begin(ctx context.Context, transport http.RoundTripper, values map[string]string) (Grant, error) {
	form := s.Session
	if form.Start == nil {
		g := Grant{Access: values["token"], SignedAt: time.Now().UTC()}
		if form.Seconds > 0 {
			g.Expires = g.SignedAt.Add(time.Duration(form.Seconds) * time.Second)
		}
		return g, nil
	}
	return s.session(ctx, transport, values, *form.Start, Grant{})
}

// Renewable reports whether a token should be renewed although it still works.
func (s Service) Renewable(g Grant) bool {
	return s.Session != nil && s.Session.Renew != nil && !g.Expires.IsZero() &&
		time.Until(g.Expires) < time.Duration(s.Session.RenewBefore)*time.Second && time.Since(g.SignedAt) > 24*time.Hour
}

// Continue renews the token of a session, or signs in again where that is possible.
func (s Service) Continue(ctx context.Context, transport http.RoundTripper, values map[string]string, old Grant) (Grant, error) {
	refused := func(err error) bool {
		var answer *Error
		return errors.As(err, &answer) && answer.Status >= 400 && answer.Status < 500 && answer.Status != 429
	}
	if s.Session.Renew != nil && old.Access != "" && (s.Session.Refresh == "" || old.Refresh != "") {
		g, err := s.session(ctx, transport, values, *s.Session.Renew, old)
		if err == nil || !refused(err) {
			return g, err
		}
	}
	if s.Session.Start == nil {
		return old, &Rejected{s.Name}
	}
	g, err := s.session(ctx, transport, values, *s.Session.Start, Grant{})
	if refused(err) {
		err = &Rejected{s.Name}
	}
	return g, err
}

func (s Service) session(ctx context.Context, transport http.RoundTripper, values map[string]string, form SessionRequest, old Grant) (Grant, error) {
	data, err := s.ask(ctx, transport, form, func(name string) (string, bool) {
		switch name {
		case "access":
			return old.Access, true
		case "refresh":
			return old.Refresh, true
		}
		text, ok := values[name]
		return text, ok
	})
	if err != nil {
		return old, err
	}
	next := old
	next.SignedAt = time.Now().UTC()
	if s.Session.Answer == "login" {
		u, err := url.Parse(strings.TrimSpace(string(data)))
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User == nil {
			return old, errors.New(s.Name + " gave no access")
		}
		password, _ := u.User.Password()
		next.Access = base64.StdEncoding.EncodeToString([]byte(u.User.Username() + ":" + password))
		next.Kept = map[string]string{"site": u.Host}
		return next, nil
	}
	var answer map[string]any
	_ = json.Unmarshal(data, &answer)
	access, _ := member(answer, s.Session.Access).(string)
	if access == "" {
		return old, &Error{Service: s.Name, Status: 200, Detail: detail(data)}
	}
	next.Access = access
	if refresh, _ := member(answer, s.Session.Refresh).(string); refresh != "" {
		next.Refresh = refresh
	}
	seconds := s.Session.Seconds
	if given, ok := member(answer, s.Session.Expires).(float64); ok {
		seconds = int64(given)
	}
	next.Expires = time.Time{}
	if seconds > 0 {
		next.Expires = next.SignedAt.Add(time.Duration(seconds) * time.Second)
	}
	return next, nil
}

// ask makes one request of a sign-in and returns the answer. value knows what the request
// may name.
func (s Service) ask(ctx context.Context, transport http.RoundTripper, form SessionRequest, value func(string) (string, bool)) ([]byte, error) {
	jwt := ""
	if s.signed != nil {
		values := map[string]string{}
		for _, id := range []string{s.signed.Key, s.signed.KeyID} {
			values[id], _ = value(id)
		}
		var err error
		if jwt, err = s.signed.token(values, time.Now()); err != nil {
			return nil, err
		}
	}
	known := func(name string) (string, bool) {
		if name == "jwt" && jwt != "" {
			return jwt, true
		}
		return value(name)
	}
	same := func(text string) string { return fill(text, known) }
	// {site} and the like go into an address as they are, and its parameters are quoted.
	quoted := func(text string) string {
		return fill(text, func(name string) (string, bool) { text, ok := known(name); return url.QueryEscape(text), ok })
	}
	site, _ := value("site")
	client := Client{Service: s, Values: map[string]string{"site": site}}
	base, query, _ := strings.Cut(form.URL, "?")
	if strings.HasPrefix(base, "/") {
		base = client.Base() + base
	}
	address := same(base)
	if query != "" {
		address += "?" + quoted(query)
	}
	if strings.HasPrefix(form.URL, "{base64:") {
		// The owner pasted this address, and the request has no key in it.
		if u, err := url.Parse(address); err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
			return nil, errors.New("this is not the whole token of " + s.Name + ". Copy it again")
		}
	} else if !client.Allowed(address) {
		return nil, ErrHost
	}
	var body io.Reader
	if form.JSON != nil {
		data, _ := json.Marshal(fillAll(form.JSON, same))
		body = bytes.NewReader(data)
	}
	kind := "application/json"
	if form.Form != nil {
		filled := url.Values{}
		for name, text := range form.Form {
			filled.Set(name, same(text))
		}
		body, kind = strings.NewReader(filled.Encode()), "application/x-www-form-urlencoded"
	}
	req, err := http.NewRequestWithContext(ctx, form.Method, address, body)
	if err != nil {
		return nil, errors.New("the address of " + s.Name + " is not valid")
	}
	req.Header.Set("Accept", "application/json")
	if s.Session != nil && s.Session.Answer != "" {
		req.Header.Set("Accept", "text/plain")
	}
	if body != nil {
		req.Header.Set("Content-Type", kind)
	}
	for name, text := range form.Header {
		req.Header.Set(name, same(text))
	}
	res, err := (&http.Client{Transport: transport, Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		return nil, errors.New("could not reach " + s.Name)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return nil, errors.New("could not reach " + s.Name)
	}
	if res.StatusCode >= 300 {
		return nil, &Error{Service: s.Name, Status: res.StatusCode, Detail: detail(data)}
	}
	return data, nil
}

// fillAll fills every text in a JSON value.
func fillAll(value any, fill func(string) string) any {
	switch v := value.(type) {
	case string:
		return fill(v)
	case []any:
		out := make([]any, len(v))
		for i := range v {
			out[i] = fillAll(v[i], fill)
		}
		return out
	case map[string]any:
		out := map[string]any{}
		for name, one := range v {
			out[name] = fillAll(one, fill)
		}
		return out
	}
	return value
}
