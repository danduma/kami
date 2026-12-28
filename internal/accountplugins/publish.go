package accountplugins

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Publishing gives a plugin of the owner to everybody. What goes out is the copy that
// runs, because agents cannot change that one between the look at it and the press.

// Private is something of the owner that should not stand in a published file.
type Private struct {
	// Secret values are searched for but never shown.
	Secret bool
	Value  string
}

// Finding is a place that the owner should look at before publishing.
type Finding struct {
	File string `json:"file"`
	Line int    `json:"line"`
	// Kind is key, mine, email or server.
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type PublishedFile struct {
	Name string `json:"name"`
	Size int    `json:"size"`
	// Text is empty for a file that is no text.
	Text string `json:"text,omitempty"`
	Data []byte `json:"-"`
}

// Publication is all that goes out.
type Publication struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	About   string `json:"about"`
	Version string `json:"version"`
	// Publisher is empty while the owner has not given a name.
	Publisher string `json:"publisher"`
	// Digest is that of the copy that runs, whatever the publisher is called.
	Digest   string          `json:"digest"`
	Files    []PublishedFile `json:"files"`
	Findings []Finding       `json:"findings"`
	// Problem is what the examples of the plugin say is wrong.
	Problem string `json:"problem,omitempty"`
}

// Publication collects the files of an installed plugin and what in them looks private.
func (p *Plugins) Publication(ctx context.Context, id, publisher string, private []Private) (Publication, error) {
	if err := p.free(id); err != nil {
		return Publication{}, err
	}
	out, err := p.collect(id, strings.TrimSpace(publisher))
	if err != nil {
		return out, err
	}
	for _, file := range out.Files {
		if file.Text != "" {
			out.Findings = append(out.Findings, scan(file, private)...)
		}
	}
	report, err := p.check(ctx, p.own(id), id)
	if err != nil {
		return out, err
	}
	if !report.OK {
		if out.Problem = report.Problem; out.Problem == "" {
			out.Problem = "not all examples of the plugin work"
		}
	}
	return out, nil
}

func (p *Plugins) collect(id, publisher string) (Publication, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	folder := p.own(id)
	if _, err := os.Stat(folder); err != nil {
		return Publication{}, ErrNone
	}
	description, err := describe(folder, id)
	if err != nil {
		return Publication{}, err
	}
	out := Publication{ID: id, Name: description.Name, About: description.About, Version: description.Version, Publisher: publisher, Findings: []Finding{}}
	// The project begins with this word, which means nobody to others.
	if out.Publisher == "" && description.Publisher != "You" {
		out.Publisher = description.Publisher
	}
	if strings.ContainsAny(out.Publisher, "\r\n") || utf8.RuneCountInString(out.Publisher) > 80 {
		return out, errors.New("the name to publish under has to be one short line")
	}
	if out.Digest, err = digest(folder); err != nil {
		return out, err
	}
	licensed := false
	err = filepath.WalkDir(folder, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if name != folder && left(name) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		inside, _ := filepath.Rel(folder, name)
		inside = filepath.ToSlash(inside)
		if inside == "connector.json" && out.Publisher != "" {
			if data, err = withPublisher(data, out.Publisher); err != nil {
				return err
			}
		}
		licensed = licensed || strings.HasPrefix(strings.ToUpper(inside), "LICENSE")
		out.Files = append(out.Files, published(inside, data))
		return nil
	})
	if err == nil && !licensed {
		holder := out.Publisher
		if holder == "" {
			holder = "the publisher of this plugin"
		}
		out.Files = append(out.Files, published("LICENSE", fmt.Appendf(nil, license, time.Now().Year(), holder)))
	}
	return out, err
}

func published(name string, data []byte) PublishedFile {
	file := PublishedFile{Name: name, Size: len(data), Data: data}
	if utf8.Valid(data) && !bytes.ContainsRune(data, 0) {
		file.Text = string(data)
	}
	return file
}

// withPublisher changes one value of connector.json and leaves the rest as it is written.
func withPublisher(data []byte, publisher string) ([]byte, error) {
	d := json.NewDecoder(bytes.NewReader(data))
	if _, err := d.Token(); err != nil {
		return nil, err
	}
	for d.More() {
		key, err := d.Token()
		if err != nil {
			return nil, err
		}
		var value json.RawMessage
		if err := d.Decode(&value); err != nil {
			return nil, err
		}
		if key == "publisher" {
			var name bytes.Buffer
			e := json.NewEncoder(&name)
			e.SetEscapeHTML(false)
			if err := e.Encode(publisher); err != nil {
				return nil, err
			}
			end := int(d.InputOffset())
			return slices.Concat(data[:end-len(value)], bytes.TrimSpace(name.Bytes()), data[end:]), nil
		}
	}
	return nil, errors.New("connector.json names no publisher")
}

var (
	// Keys as the well-known services write them, and anything called a secret with a long value.
	keys      = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)[-_][\w-]{12,}|\bsk-[A-Za-z0-9]{20,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bxox[abeoprs]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|(?i:\b(?:api[_-]?key|token|secret|password|passwd|bearer)\b["']?\s*[:= ]\s*["']?)[A-Za-z0-9+/_.=-]{20,}`)
	emails    = regexp.MustCompile(`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`)
	addresses = regexp.MustCompile(`https?://[^\s"'<>\x60\\)]+`)
	// These names belong to nobody (RFC 2606).
	invented = regexp.MustCompile(`(?i)(?:^|[.@])(?:example\.(?:com|net|org)|example|test|invalid)$`)
)

func scan(file PublishedFile, private []Private) []Finding {
	out := []Finding{}
	for i, line := range strings.Split(file.Text, "\n") {
		add := func(kind, text string) {
			f := Finding{File: file.Name, Line: i + 1, Kind: kind, Text: text}
			if !slices.Contains(out, f) {
				out = append(out, f)
			}
		}
		lower := strings.ToLower(line)
		for _, own := range private {
			// Shorter ones stand in any text.
			value := strings.TrimSpace(own.Value)
			if len(value) < 4 || !strings.Contains(lower, strings.ToLower(value)) {
				continue
			}
			if own.Secret {
				add("key", hidden(value))
			} else {
				add("mine", value)
			}
		}
		for _, key := range keys.FindAllString(line, -1) {
			add("key", hidden(key))
		}
		for _, email := range emails.FindAllString(line, -1) {
			if !invented.MatchString(email) {
				add("email", email)
			}
		}
		for _, address := range addresses.FindAllString(line, -1) {
			if u, err := url.Parse(address); err == nil && inside(u.Hostname()) {
				add("server", u.Host)
			}
		}
	}
	return out
}

// hidden shows enough of a key to find it.
func hidden(key string) string {
	if len(key) < 12 {
		return "…"
	}
	return key[:4] + "…"
}

// inside says that a server is only reached from the owner's own network.
func inside(host string) bool {
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()
	}
	host = strings.ToLower(host)
	for _, end := range []string{".local", ".lan", ".internal", ".home", ".ts.net"} {
		if strings.HasSuffix(host, end) {
			return true
		}
	}
	return false
}

const license = `MIT License

Copyright (c) %d %s

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`
