// Package programs offers open-source programs that run beside Kami, for a business that wants
// a bigger one than Kami's own Apps. The recovery service runs them; this is the Host's part: the
// list of programs, their secrets, the owner's word, the copies and the connection to Kami.
package programs

import (
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"

	"kami/internal/keeper/protocol"
)

//go:embed catalog/*.json
var catalogFiles embed.FS

// Entry is a program that Kami offers. Its recipe has names in {{…}} where each installation has
// a value of its own: the secrets, {{address}}, {{email}} and {{port}}.
type Entry struct {
	protocol.Program
	Category string `json:"category"`
	About    string `json:"about"`
	Licence  string `json:"licence"`
	Site     string `json:"site"`   // of its maker
	Hosted   string `json:"hosted"` // where its maker runs it for others
	// Secrets are made for each installation: "text" or "base64".
	Secrets map[string]string `json:"secrets"`
	// Account is the first one. Without it, whoever opens the program first makes it.
	Account *struct {
		User   string `json:"user"`
		Secret string `json:"secret"`
	} `json:"account"`
	First  string `json:"first"` // what the owner does first
	Plugin struct {
		Service string `json:"service"`
		// Values connect it without the owner. They are missing if the program gives a key only
		// to somebody who has signed in.
		Values map[string]string `json:"values"`
		// Token is found in what a part writes when it starts for the first time.
		Token *struct {
			Part string `json:"part"`
			Find string `json:"find"`
		} `json:"token"`
	} `json:"plugin"`
}

// Catalog lists what Kami offers, by name.
var Catalog = mustCatalog()

func mustCatalog() []Entry {
	files, err := catalogFiles.ReadDir("catalog")
	if err != nil {
		panic(err)
	}
	var out []Entry
	for _, file := range files {
		data, err := catalogFiles.ReadFile(path.Join("catalog", file.Name()))
		if err != nil {
			panic(err)
		}
		var entry Entry
		if err := json.Unmarshal(data, &entry); err != nil {
			panic(fmt.Errorf("%s: %w", file.Name(), err))
		}
		for _, part := range entry.Parts {
			entry.Memory += part.Memory
		}
		out = append(out, entry)
	}
	slices.SortFunc(out, func(a, b Entry) int { return strings.Compare(a.Name, b.Name) })
	return out
}

func find(id string) (Entry, bool) {
	at := slices.IndexFunc(Catalog, func(e Entry) bool { return e.ID == id })
	if at < 0 {
		return Entry{}, false
	}
	return Catalog[at], true
}

var placeholder = regexp.MustCompile(`\{\{([a-z]+)\}\}`)

// uses says whether the recipe or the account names a value.
func (e Entry) uses(name string) bool {
	data, _ := json.Marshal(e)
	return strings.Contains(string(data), "{{"+name+"}}")
}

// Recipe fills in the values of one installation.
func (e Entry) Recipe(values map[string]string) (protocol.Program, error) {
	var missing []string
	fill := func(text string) string {
		return placeholder.ReplaceAllStringFunc(text, func(found string) string {
			if found == protocol.PortHere { // The recovery service knows it.
				return found
			}
			value, there := values[found[2:len(found)-2]]
			if !there {
				missing = append(missing, found)
			}
			return value
		})
	}
	out := e.Program
	out.Parts = slices.Clone(e.Parts)
	for i, part := range out.Parts {
		env, files, command := map[string]string{}, map[string]string{}, slices.Clone(part.Command)
		for name, text := range part.Env {
			env[name] = fill(text)
		}
		for name, text := range part.Files {
			files[name] = fill(text)
		}
		for n := range command {
			command[n] = fill(command[n])
		}
		ready := slices.Clone(part.Ready)
		for n := range ready {
			ready[n] = fill(ready[n])
		}
		out.Parts[i].Env, out.Parts[i].Files, out.Parts[i].Command, out.Parts[i].Ready = env, files, command, ready
	}
	if len(missing) > 0 {
		return out, fmt.Errorf("%s has no value for %s", e.Name, strings.Join(missing, ", "))
	}
	return out, nil
}

// NewSecrets makes those that an installation does not have yet.
func (e Entry) NewSecrets(had map[string]string) map[string]string {
	out := map[string]string{}
	for name, value := range had {
		out[name] = value
	}
	for name, kind := range e.Secrets {
		if out[name] != "" {
			continue
		}
		if kind == "base64" {
			key := make([]byte, 32)
			_, _ = rand.Read(key)
			out[name] = base64.StdEncoding.EncodeToString(key)
		} else {
			out[name] = rand.Text()
		}
	}
	return out
}
