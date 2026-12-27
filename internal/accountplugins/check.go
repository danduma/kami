package accountplugins

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/thirdparty/accounts"
)

// Example is one job in examples.json: what the service answers, and what must come out.
type Example struct {
	Name   string            `json:"name"`
	Do     string            `json:"do"` // signin, profile, list, act or publish
	Source string            `json:"source"`
	Action string            `json:"action"`
	Input  json.RawMessage   `json:"input"`
	Post   json.RawMessage   `json:"post"`
	Values map[string]string `json:"values"`
	// Answers have keys such as "GET /api/invoices?page=1". The address may be a path or
	// whole, and the parameters may be left out.
	Answers map[string]Answer `json:"answers"`
	Expect  struct {
		Result json.RawMessage `json:"result"`
		Items  json.RawMessage `json:"items"`
		// Sent are requests that change something, as "POST /api/invoices", in order.
		Sent []struct {
			Request string          `json:"request"`
			JSON    json.RawMessage `json:"json"`
			Text    string          `json:"text"`
		} `json:"sent"`
		Error string `json:"error"`
	} `json:"expect"`
}

type Answer struct {
	Status int               `json:"status"`
	Header map[string]string `json:"header"`
	JSON   json.RawMessage   `json:"json"`
	Text   string            `json:"text"`
}

// Report is what a check found.
type Report struct {
	OK       bool      `json:"ok"`
	Examples []Outcome `json:"examples"`
	// Missing are parts of the plugin that no example covers.
	Missing []string `json:"missing,omitempty"`
	Problem string   `json:"problem,omitempty"`
}

type Outcome struct {
	Name    string `json:"name"`
	OK      bool   `json:"ok"`
	Problem string `json:"problem,omitempty"`
}

// pretended answers as an example says.
type pretended struct {
	mu       sync.Mutex
	service  accounts.Service
	site     string
	answers  map[string]Answer
	sent     []sentRequest
	unknown  []string
	unsigned []string
}

type sentRequest struct {
	name string
	body []byte
}

func (p *pretended) RoundTrip(r *http.Request) (*http.Response, error) {
	var body []byte
	if r.Body != nil {
		body, _ = io.ReadAll(r.Body)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	whole := r.URL.Scheme + "://" + r.URL.Host
	names := []string{r.Method + " " + r.URL.RequestURI(), r.Method + " " + whole + r.URL.RequestURI(), r.Method + " " + r.URL.EscapedPath(), r.Method + " " + whole + r.URL.EscapedPath()}
	if !p.service.ReadsOnly(accounts.Request{Method: r.Method, URL: r.URL.String(), Body: body}) {
		p.sent = append(p.sent, sentRequest{names[1], body})
	}
	status, data, header := 404, []byte(`{"error":"no example answers this"}`), http.Header{}
	found := false
	for name, answer := range p.answers {
		if !slices.ContainsFunc(names, func(asked string) bool { return same(name, asked) }) {
			continue
		}
		// One with parameters fits better than one without.
		if found && !strings.Contains(name, "?") {
			continue
		}
		found = true
		if status = answer.Status; status == 0 {
			status = 200
		}
		data = []byte(answer.Text)
		if len(answer.JSON) > 0 {
			data = answer.JSON
			header.Set("Content-Type", "application/json")
		}
		for key, value := range answer.Header {
			header.Set(key, value)
		}
	}
	if !found {
		p.unknown = append(p.unknown, names[0])
	}
	return &http.Response{StatusCode: status, Status: http.StatusText(status), Header: header, Body: io.NopCloser(bytes.NewReader(data)), Request: r, ProtoMajor: 1, ProtoMinor: 1}, nil
}

// same compares two requests, whatever the order of their parameters.
func same(one, other string) bool {
	oneAddress, oneQuery, _ := strings.Cut(one, "?")
	otherAddress, otherQuery, _ := strings.Cut(other, "?")
	if oneAddress != otherAddress {
		return false
	}
	a, _ := url.ParseQuery(oneQuery)
	b, _ := url.ParseQuery(otherQuery)
	return a.Encode() == b.Encode()
}

func (p *Plugins) check(ctx context.Context, folder, id string) (Report, error) {
	report := Report{Examples: []Outcome{}}
	fail := func(err error) (Report, error) { report.Problem = err.Error(); return report, nil }
	description, err := describe(folder, id)
	if err != nil {
		return fail(err)
	}
	if _, err := os.Stat(filepath.Join(folder, "main.mjs")); err != nil {
		return fail(errors.New("main.mjs is missing"))
	}
	data, err := os.ReadFile(filepath.Join(folder, "examples.json"))
	if err != nil {
		return fail(errors.New("examples.json is missing; write an example for each source and action from the documentation of the service"))
	}
	var examples []Example
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&examples); err != nil {
		return fail(fmt.Errorf("examples.json: %w", err))
	}
	// The programs of agents may write into the project, so what is checked is a copy.
	temporary, err := os.MkdirTemp("", "kami-check-")
	if err != nil {
		return report, err
	}
	defer os.RemoveAll(temporary)
	if err := copyPlugin(folder, temporary); err != nil {
		return fail(err)
	}
	service := description.Service(p.runner(temporary, p.runtime()))
	report.Examples = make([]Outcome, len(examples))
	report.OK = true
	var wait sync.WaitGroup
	slots := make(chan struct{}, 4)
	for i, example := range examples {
		wait.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			ctx, cancel := context.WithTimeout(ctx, time.Minute)
			defer cancel()
			name := example.Name
			if name == "" {
				name = strings.TrimSpace(example.Do + " " + example.Source + example.Action)
			}
			report.Examples[i] = Outcome{Name: name, OK: true}
			if err := example.run(ctx, service); err != nil {
				report.Examples[i].OK, report.Examples[i].Problem = false, err.Error()
			}
		})
	}
	wait.Wait()
	for _, outcome := range report.Examples {
		report.OK = report.OK && outcome.OK
	}
	covered := func(do, part string) bool {
		return slices.ContainsFunc(examples, func(e Example) bool { return e.Do == do && e.Source+e.Action == part })
	}
	if !covered("profile", "") {
		report.Missing = append(report.Missing, "profile")
	}
	for _, source := range description.Sources {
		if !covered("list", source.ID) {
			report.Missing = append(report.Missing, "source "+source.ID)
		}
	}
	for _, action := range description.Actions {
		if !covered("act", action.ID) {
			report.Missing = append(report.Missing, "action "+action.ID)
		}
	}
	if len(report.Missing) > 0 {
		report.OK = false
	}
	return report, nil
}

func (e Example) run(ctx context.Context, service accounts.Service) error {
	values := map[string]string{}
	for _, field := range service.Fields {
		values[field.ID] = field.Default
		if field.Secret {
			values[field.ID] = "example-secret"
		}
		if field.ID == "site" && field.Default == "" {
			values["site"] = map[bool]string{false: "example.com", true: "https://example.com"}[service.Local]
		}
	}
	for id, value := range e.Values {
		values[id] = value
	}
	network := &pretended{service: service, answers: e.Answers}
	client := &accounts.Client{Service: service, Values: values, Transport: network,
		Wait:  func(ctx context.Context, _ time.Duration) error { return ctx.Err() },
		Token: func(context.Context, string) (string, error) { return "example-token", nil }}
	var result any
	items := []map[string]any{}
	var err error
	switch e.Do {
	case "signin":
		if service.Session == nil {
			return errors.New(`connector.json has no "session"`)
		}
		var grant accounts.Grant
		grant, err = service.Begin(ctx, network, values)
		result = map[string]any{"access": grant.Access, "refresh": grant.Refresh}
	case "profile":
		var profile accounts.Profile
		if profile, err = service.Profile(ctx, client); err == nil && profile.Name == "" && profile.Handle == "" {
			return errors.New("profile has to return a name or a handle, so that the owner sees which account it is")
		}
		result = profile
	case "list":
		i := slices.IndexFunc(service.Sources, func(s accounts.Source) bool { return s.ID == e.Source })
		if i < 0 {
			return fmt.Errorf("connector.json has no source %q", e.Source)
		}
		ids := map[string]bool{}
		err = service.Sources[i].List(ctx, client, func(item accounts.Item) error {
			if item.ID == "" || item.Title == "" || ids[item.ID] {
				return fmt.Errorf("every item needs a title and an id of its own; this one has id %q and title %q", item.ID, item.Title)
			}
			ids[item.ID] = true
			at := ""
			if !item.At.IsZero() {
				at = item.At.UTC().Format(time.RFC3339)
			}
			items = append(items, map[string]any{"id": item.ID, "version": item.Version, "title": item.Title, "url": item.URL, "author": item.Author, "text": item.Text, "at": at})
			return nil
		})
	case "act":
		action, ok := service.Action(e.Action)
		if !ok {
			return fmt.Errorf("connector.json has no action %q", e.Action)
		}
		input := e.Input
		if len(input) == 0 {
			input = json.RawMessage(`{}`)
		}
		var out json.RawMessage
		out, err = service.Act(ctx, client, action, input, &accounts.Run{})
		if err == nil && len(out) > 0 {
			err = json.Unmarshal(out, &result)
		}
	case "publish":
		if service.Poster == nil {
			return errors.New(`connector.json has no "post"`)
		}
		var post accounts.Post
		if err := json.Unmarshal(e.Post, &post); err != nil {
			return fmt.Errorf("post: %w", err)
		}
		var address string
		address, err = service.Poster.Publish(ctx, client, post, memory{})
		result = map[string]any{"url": address}
	default:
		return fmt.Errorf(`"do" is signin, profile, list, act or publish, not %q`, e.Do)
	}
	network.mu.Lock()
	defer network.mu.Unlock()
	also := ""
	if len(network.unknown) > 0 {
		also = "\nNo answer in this example fits: " + strings.Join(network.unknown, "; ")
	}
	if e.Expect.Error != "" {
		if err == nil || !strings.Contains(err.Error(), e.Expect.Error) {
			return fmt.Errorf("it should have failed with %q, but the outcome was: %v%s", e.Expect.Error, err, also)
		}
		return nil
	}
	if err != nil {
		var broken *Broken
		if errors.As(err, &broken) {
			return fmt.Errorf("%s\n%s%s", broken.Message, broken.Output, also)
		}
		return fmt.Errorf("%w%s", err, also)
	}
	if also != "" {
		return errors.New(strings.TrimSpace(also))
	}
	if len(e.Expect.Result) > 0 {
		if err := within("result", e.Expect.Result, result); err != nil {
			return err
		}
	}
	if e.Do == "list" {
		if len(e.Expect.Items) == 0 {
			return errors.New(`"expect" needs "items", what the source has to give`)
		}
		if err := within("items", e.Expect.Items, items); err != nil {
			return err
		}
	}
	if e.Do != "act" && e.Do != "publish" {
		return nil
	}
	if len(network.sent) != len(e.Expect.Sent) {
		names := []string{}
		for _, r := range network.sent {
			names = append(names, r.name)
		}
		return fmt.Errorf(`"expect.sent" has %d requests that change something, but %d were made: %s`, len(e.Expect.Sent), len(names), strings.Join(names, "; "))
	}
	for i, want := range e.Expect.Sent {
		got := network.sent[i]
		method, address, _ := strings.Cut(got.name, " ")
		short := address
		if u, err := url.Parse(address); err == nil {
			short = u.RequestURI()
		}
		if !same(want.Request, got.name) && !same(want.Request, method+" "+short) {
			return fmt.Errorf("request %d should be %s, and is %s", i+1, want.Request, got.name)
		}
		if len(want.JSON) > 0 {
			var body any
			if err := json.Unmarshal(got.body, &body); err != nil {
				return fmt.Errorf("the body of %s is not JSON: %s", want.Request, got.body)
			}
			if err := within("json of "+want.Request, want.JSON, body); err != nil {
				return err
			}
		}
		if want.Text != "" && !strings.Contains(string(got.body), want.Text) {
			return fmt.Errorf("the body of %s should have %q in it, and is %s", want.Request, want.Text, got.body)
		}
	}
	return nil
}

type memory map[string]string

func (m memory) Get(name string) string       { return m[name] }
func (m memory) Set(name, value string) error { m[name] = value; return nil }

// within reports what of the wanted value is missing in the one there is. More members in
// an object are no mistake, but a list has to have the same length.
func within(where string, want json.RawMessage, got any) error {
	var wanted, there any
	if err := json.Unmarshal(want, &wanted); err != nil {
		return err
	}
	data, err := json.Marshal(got)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, &there); err != nil {
		return err
	}
	return compare(where, wanted, there)
}

func compare(where string, want, got any) error {
	text := func(v any) string {
		data, _ := json.Marshal(v)
		if len(data) > 400 {
			data = append(data[:400:400], "…"...)
		}
		return string(data)
	}
	switch w := want.(type) {
	case map[string]any:
		g, ok := got.(map[string]any)
		if !ok {
			return fmt.Errorf("%s should be %s, and is %s", where, text(want), text(got))
		}
		for name, value := range w {
			if err := compare(where+"."+name, value, g[name]); err != nil {
				return err
			}
		}
	case []any:
		g, ok := got.([]any)
		if !ok || len(g) != len(w) {
			return fmt.Errorf("%s should be %s, and is %s", where, text(want), text(got))
		}
		for i := range w {
			if err := compare(fmt.Sprintf("%s[%d]", where, i), w[i], g[i]); err != nil {
				return err
			}
		}
	default:
		if want != got {
			return fmt.Errorf("%s should be %s, and is %s", where, text(want), text(got))
		}
	}
	return nil
}
