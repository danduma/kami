package accounts

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

// Job is one thing that a plugin's program is started for.
type Job struct {
	Do    string `json:"do"` // profile, list, act, publish or find
	Input any    `json:"input"`
}

// RunProgram starts the program of a plugin for one job and returns what it made. The
// program reaches nothing by itself: all it wants arrives at answer.
type RunProgram func(ctx context.Context, job Job, answer func(ctx context.Context, call string, input json.RawMessage) (any, error)) (json.RawMessage, error)

type program struct{ run RunProgram }

// asked is a request that a program wants made.
type asked struct {
	Method string            `json:"method"`
	URL    string            `json:"url"` // or a path on the owner's server
	Query  map[string]string `json:"query"`
	Header map[string]string `json:"header"`
	JSON   json.RawMessage   `json:"json"`
	Text   string            `json:"text"`
	// Picture sends a picture of the post as the body.
	Picture string `json:"picture"`
	// Form is a multipart form.
	Form []struct {
		Name    string `json:"name"`
		Value   string `json:"value"`
		Picture string `json:"picture"`
	} `json:"form"`
	// Publishes marks the request that makes the post public.
	Publishes bool `json:"publishes"`
}

type answered struct {
	Status int               `json:"status"`
	Header map[string]string `json:"header"`
	Body   string            `json:"body"`
}

func (a asked) request(pictures []Picture) (Request, error) {
	in := Request{Method: a.Method, URL: a.URL, Query: url.Values{}, Header: http.Header{}, Body: []byte(a.Text)}
	if in.Method == "" {
		in.Method = "GET"
	}
	for key, value := range a.Query {
		in.Query.Set(key, value)
	}
	for key, value := range a.Header {
		in.Header.Set(key, value)
	}
	if len(a.JSON) > 0 && string(a.JSON) != "null" {
		in.Body = a.JSON
	}
	find := func(id string) (Picture, error) {
		for _, p := range pictures {
			if p.ID == id {
				return p, nil
			}
		}
		return Picture{}, fmt.Errorf("this post has no picture %q", id)
	}
	if a.Picture != "" {
		p, err := find(a.Picture)
		if err != nil {
			return in, err
		}
		in.Body = p.Data
		if in.Header.Get("Content-Type") == "" {
			in.Header.Set("Content-Type", p.Type)
		}
	}
	if len(a.Form) > 0 {
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		for _, field := range a.Form {
			if field.Picture == "" {
				_ = form.WriteField(field.Name, field.Value)
				continue
			}
			p, err := find(field.Picture)
			if err != nil {
				return in, err
			}
			part, _ := form.CreatePart(textproto.MIMEHeader{"Content-Type": {p.Type},
				"Content-Disposition": {fmt.Sprintf(`form-data; name=%q; filename="picture.%s"`, field.Name, strings.TrimPrefix(p.Type, "image/"))}})
			_, _ = part.Write(p.Data)
		}
		_ = form.Close()
		in.Body = body.Bytes()
		in.Header.Set("Content-Type", form.FormDataContentType())
	}
	return in, nil
}

// changing is asked before a request that changes something, and what it returns hears
// the status of the answer.
type changing func(Request) (func(status int), error)

// fetch makes a request that a program asked for. Without steps and change nothing may
// change.
func (p program) fetch(ctx context.Context, c *Client, raw json.RawMessage, pictures []Picture, steps Steps, change changing) (answered, error) {
	var a asked
	if err := json.Unmarshal(raw, &a); err != nil {
		return answered{}, err
	}
	if base := c.Base(); base != "" && strings.HasPrefix(a.URL, "/") {
		a.URL = base + a.URL
	}
	in, err := a.request(pictures)
	if err != nil {
		return answered{}, err
	}
	if !c.Allowed(in.URL) {
		return answered{}, fmt.Errorf("%w: %s", ErrHost, in.URL)
	}
	reads := c.Service.ReadsOnly(in)
	heard := func(int) {}
	if steps == nil && !reads {
		if change == nil {
			return answered{}, errors.New("only looking things up is possible here")
		}
		if heard, err = change(in); err != nil {
			return answered{}, err
		}
	}
	if a.Publishes && steps != nil {
		if err := steps.Set(Sending, "yes"); err != nil {
			return answered{}, err
		}
	}
	var out Response
	if reads && steps == nil {
		if out, err = c.raw(ctx, in); err != nil {
			var refused *Error
			if !errors.As(err, &refused) || refused.Status == 401 || refused.Status == 429 || refused.Status >= 500 {
				return answered{}, err
			}
		}
	} else if out, err = c.Do(ctx, in); err != nil {
		var network *net.OpError
		var rejected *Rejected
		if errors.As(err, &rejected) || errors.As(err, &network) && network.Op == "dial" {
			heard(http.StatusBadRequest) // It never got there.
		}
		return answered{}, err
	}
	heard(out.Status)
	if a.Publishes && steps != nil && out.Status >= 400 && out.Status < 500 && out.Status != 408 {
		if err := steps.Set(Sending, ""); err != nil { // The network refused it.
			return answered{}, err
		}
	}
	result := answered{Status: out.Status, Header: map[string]string{}, Body: strings.ToValidUTF8(string(out.Body), "")}
	for name := range out.Header {
		result.Header[strings.ToLower(name)] = out.Header.Get(name)
	}
	return result, nil
}

func (p program) profile(ctx context.Context, c *Client) (Profile, error) {
	var profile Profile
	raw, err := p.run(ctx, Job{"profile", map[string]any{"values": c.open()}}, p.reading(c, nil))
	if err == nil {
		err = json.Unmarshal(raw, &profile)
	}
	return profile, err
}

// open are the values that are no secrets.
func (c *Client) open() map[string]string {
	out := map[string]string{}
	for _, f := range c.Service.Fields {
		if !f.Secret {
			out[f.ID] = c.Values[f.ID]
		}
	}
	return out
}

func (p program) reading(c *Client, more func(call string, input json.RawMessage) (any, error)) func(context.Context, string, json.RawMessage) (any, error) {
	return func(ctx context.Context, call string, input json.RawMessage) (any, error) {
		if call == "fetch" {
			return p.fetch(ctx, c, input, nil, nil, nil)
		}
		if more != nil {
			return more(call, input)
		}
		return nil, fmt.Errorf("unknown call %q", call)
	}
}

func (p program) list(ctx context.Context, c *Client, source string, emit func(Item) error) error {
	var stopped error
	since := ""
	if !c.Since.IsZero() {
		since = c.Since.UTC().Format(time.RFC3339)
	}
	_, err := p.run(ctx, Job{"list", map[string]any{"source": source, "values": c.open(), "since": since}}, p.reading(c, func(call string, input json.RawMessage) (any, error) {
		if call != "items" {
			return nil, fmt.Errorf("unknown call %q", call)
		}
		var items []struct {
			ID, Version, Title, URL, Author, Text string
			At                                    time.Time
			Record                                *Record
		}
		if err := json.Unmarshal(input, &items); err != nil {
			return nil, err
		}
		for _, i := range items {
			if stopped = emit(Item{ID: i.ID, Version: i.Version, Title: i.Title, URL: i.URL, Author: i.Author, Text: i.Text, At: i.At, Record: i.Record}); stopped != nil {
				return nil, stopped
			}
		}
		return true, nil
	}))
	if stopped != nil {
		return stopped
	}
	return err
}

func (p program) posting(c *Client, pictures []Picture, steps Steps, change bool) func(context.Context, string, json.RawMessage) (any, error) {
	return func(ctx context.Context, call string, input json.RawMessage) (any, error) {
		switch call {
		case "fetch":
			if !change {
				return p.fetch(ctx, c, input, nil, nil, nil)
			}
			return p.fetch(ctx, c, input, pictures, steps, nil)
		case "step":
			var step struct{ Name, Value string }
			if err := json.Unmarshal(input, &step); err != nil {
				return nil, err
			}
			if step.Name == Sending {
				return nil, errors.New("Kami keeps this step itself")
			}
			return true, steps.Set(step.Name, step.Value)
		case "recall":
			var name string
			if err := json.Unmarshal(input, &name); err != nil {
				return nil, err
			}
			return steps.Get(name), nil
		}
		return nil, fmt.Errorf("unknown call %q", call)
	}
}

func (p program) publish(ctx context.Context, c *Client, post Post, steps Steps) (string, error) {
	var out struct {
		URL string `json:"url"`
	}
	pictures := post.Pictures
	if post.Link != nil && post.Link.Picture != nil {
		pictures = append(pictures[:len(pictures):len(pictures)], *post.Link.Picture)
	}
	raw, err := p.run(ctx, Job{"publish", map[string]any{"post": post, "values": c.open()}}, p.posting(c, pictures, steps, true))
	if err == nil {
		err = json.Unmarshal(raw, &out)
	}
	return out.URL, err
}

func (p program) find(ctx context.Context, c *Client, post Post, steps Steps) (string, bool, error) {
	// A program without this answers null.
	var out *struct {
		URL string `json:"url"`
	}
	raw, err := p.run(ctx, Job{"find", map[string]any{"post": post, "values": c.open()}}, p.posting(c, nil, steps, false))
	if err == nil {
		err = json.Unmarshal(raw, &out)
	}
	if err != nil || out == nil {
		return "", false, err
	}
	return out.URL, true, nil
}
