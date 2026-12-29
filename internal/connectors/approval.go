package connectors

import (
	"bytes"
	"cmp"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"kami/thirdparty/accounts"
)

// decodeMail reads mail as Gmail takes it, with or without padding.
func decodeMail(text string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(text, "=\r\n"))
}

// readableBody shows a request body to the person who has to approve it. Mail
// travels as base64, which nobody can judge, so it is shown decoded.
func readableBody(body []byte) string {
	mail, value, ok := decodedBody(body)
	if !ok {
		return notJSON(body)
	}
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	_ = encoder.Encode(value)
	return strings.Join(append(mail, strings.TrimSpace(out.String())), "\n\n")
}

func notJSON(body []byte) string {
	if utf8.Valid(body) {
		return string(body)
	}
	return "Data that is not text."
}

// decodedBody takes the mail out of a JSON body.
func decodedBody(body []byte) (mail []string, value any, ok bool) {
	if json.Unmarshal(body, &value) != nil {
		return nil, nil, false
	}
	var walk func(any) any
	walk = func(v any) any {
		switch v := v.(type) {
		case map[string]any:
			for key, child := range v {
				text, ok := child.(string)
				if key == "raw" && ok {
					data, err := decodeMail(text)
					if err == nil && utf8.Valid(data) {
						mail = append(mail, string(data))
						v[key] = "(shown above)"
						continue
					}
				}
				v[key] = walk(child)
			}
		case []any:
			for i := range v {
				v[i] = walk(v[i])
			}
		}
		return v
	}
	return mail, walk(value), true
}

// exactly stands between what a request does in plain lines and the request itself. Clients
// look for it, to show the second part only when the owner asks for it.
const exactly = "\n\nThe exact request:\n"

const maxPlain = 6000 // characters of the plain lines of a request

// plainBody lists what a body says, one field per line.
func plainBody(body []byte) []string {
	mail, value, ok := decodedBody(body)
	if !ok {
		return []string{notJSON(body)}
	}
	lines := mail
	var walk func(name string, value any)
	walk = func(name string, value any) {
		switch v := value.(type) {
		case map[string]any:
			for _, key := range slices.Sorted(maps.Keys(v)) {
				if key == "raw" && v[key] == "(shown above)" {
					continue
				}
				walk(strings.TrimPrefix(name+" › "+key, " › "), v[key])
			}
		case []any:
			simple := []string{}
			for _, one := range v {
				switch one.(type) {
				case map[string]any, []any:
				default:
					simple = append(simple, fmt.Sprint(one))
				}
			}
			if len(simple) == len(v) {
				walk(name, strings.Join(simple, ", "))
				return
			}
			for i, one := range v {
				walk(fmt.Sprint(name, " ", i+1), one)
			}
		case nil:
			walk(name, "(empties it)")
		case float64:
			walk(name, strconv.FormatFloat(v, 'f', -1, 64))
		default:
			lines = append(lines, strings.TrimPrefix(fmt.Sprint(name, ": ", v), ": "))
		}
	}
	walk("", value)
	return lines
}

// plainRequest says what a request does in lines that can be read, all of it written by Kami:
// the agent's reason is only a claim.
func plainRequest(a apiArgs, in accounts.Request) []string {
	u, err := url.Parse(in.URL)
	if err != nil {
		return nil
	}
	does := map[string]string{"DELETE": "Deletes", "PUT": "Replaces", "PATCH": "Changes"}[in.Method]
	lines := []string{cmp.Or(does, "Sends to") + ": " + u.Host + u.Path}
	query := u.Query()
	maps.Copy(query, in.Query)
	for _, name := range slices.Sorted(maps.Keys(query)) {
		if !accounts.OnlyShapes(name) {
			lines = append(lines, name+": "+strings.Join(query[name], ", "))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(in.Header)) {
		if !slices.Contains([]string{"Accept", "Accept-Language", "Content-Type"}, http.CanonicalHeaderKey(name)) {
			lines = append(lines, name+": "+strings.Join(in.Header[name], ", "))
		}
	}
	if a.BodyFile != "" {
		return append(lines, fmt.Sprintf("File: %s (%d bytes)", a.BodyFile, len(in.Body)))
	}
	if len(in.Body) > 0 {
		lines = append(lines, plainBody(in.Body)...)
	}
	return lines
}

// inPlainWords puts what a request does before the request itself.
func inPlainWords(lines []string, request string) string {
	plain := strings.Join(lines, "\n")
	return shown(plain, maxPlain, len(plain)) + exactly + request
}
