package connectors

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"kami/internal/publicnet"
	"kami/thirdparty/accounts"
)

const website = "website"

var keyFormat = regexp.MustCompile("^[!-~]+$")
var vaultError = errors.New("website key unavailable")

// A mounted key can live outside the Host data volume. For local installs,
// generate a private key once, separately from the SQLite database.
func (s *Service) vault(create bool) (cipher.AEAD, error) {
	path := os.Getenv("KAMI_CONNECTOR_KEY_FILE")
	if path == "" {
		path = filepath.Join(filepath.Dir(s.options.Path), ".website-key.token")
		if create {
			if err := s.ensureWebsiteKey(path); err != nil {
				return nil, vaultError
			}
		}
	}
	key, err := os.ReadFile(path)
	if err != nil || len(key) != 32 {
		return nil, vaultError
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, vaultError
	}
	return cipher.NewGCMWithRandomNonce(block)
}

// Called under settings. Never replace a lost key for existing connections.
func (s *Service) ensureWebsiteKey(path string) error {
	var existing bool
	if err := s.store.db.QueryRow("SELECT EXISTS(SELECT 1 FROM website_keys)").Scan(&existing); err != nil || existing {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	key := make([]byte, 32)
	rand.Read(key)
	_, err = f.Write(key)
	return errors.Join(err, f.Sync(), f.Close())
}

func binding(c Connection) []byte {
	return []byte(c.ID + "\x00" + c.Service + "\x00" + c.Values["auth"])
}

func (s *Service) addWebsite(host string, values map[string]string) (Connection, error) {
	s.settings.Lock()
	defer s.settings.Unlock()
	var c Connection
	key, auth := values["key"], values["auth"]
	if !accounts.Website(host) || values["host"] != host || len(key) > 4096 || !keyFormat.MatchString(key) || (auth != "bearer" && auth != "x-api-key") {
		return c, invalid("check the website and API key")
	}
	vault, err := s.vault(true)
	if err != nil {
		return c, err
	}
	id, err := s.unusedID("website")
	if err != nil {
		return c, err
	}
	c = Connection{ID: id, Service: host, Name: host, Method: website, Access: Ask, Index: []string{}, CreatedAt: time.Now().UTC(), Values: map[string]string{"auth": auth}}
	data, err := json.Marshal(c)
	if err != nil {
		return c, err
	}
	tx, err := s.store.db.Begin()
	if err != nil {
		return c, err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO connections(id,data) VALUES(?,?)", id, string(data)); err != nil {
		return c, err
	}
	if _, err = tx.Exec("INSERT INTO website_keys(id,sealed) VALUES(?,?)", id, vault.Seal(nil, nil, []byte(key), binding(c))); err != nil {
		return c, err
	}
	if err = tx.Commit(); err != nil {
		return c, err
	}
	s.options.Changed()
	return c, nil
}

func (s *Service) websiteKey(c Connection) ([]byte, error) {
	var sealed []byte
	if err := s.store.db.QueryRow("SELECT sealed FROM website_keys WHERE id=?", c.ID).Scan(&sealed); err != nil {
		return nil, vaultError
	}
	vault, err := s.vault(false)
	if err != nil {
		return nil, err
	}
	key, err := vault.Open(nil, nil, sealed, binding(c))
	if err != nil {
		return nil, vaultError
	}
	return key, nil
}

func websiteRequest(ctx context.Context, c Connection, in accounts.Request) (*http.Request, error) {
	u, err := url.Parse(in.URL)
	if err != nil || !accounts.Website(c.Service) || u.Scheme != "https" || u.Host != c.Service || u.User != nil || u.Fragment != "" || u.Opaque != "" || len(in.Header) > 0 {
		return nil, errors.New("use the connected HTTPS domain without extra headers")
	}
	q := u.Query()
	for name, values := range in.Query {
		q[name] = values
	}
	u.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(ctx, in.Method, u.String(), bytes.NewReader(in.Body))
	if err != nil {
		return nil, ErrInvalid
	}
	req.Header.Set("Accept", "application/json")
	if len(in.Body) > 0 {
		if !json.Valid(in.Body) || in.Method == "GET" || in.Method == "HEAD" {
			return nil, invalid("send a JSON body only for changes")
		}
		req.Header.Set("Content-Type", "application/json")
	}
	return req, nil
}

// Use one round trip. No proxy, redirects, cookies, response headers, remote
// error bodies, or transport errors cross the credential boundary.
func (s *Service) callWebsite(ctx context.Context, c Connection, in accounts.Request) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := websiteRequest(ctx, c, in)
	if err != nil {
		return "", err
	}
	key, err := s.websiteKey(c)
	if err != nil {
		return "", err
	}
	if c.Values["auth"] == "bearer" {
		req.Header.Set("Authorization", "Bearer "+string(key))
	} else {
		req.Header.Set("X-API-Key", string(key))
	}
	if s.options.Transport != nil {
		return websiteReply(s.options.Transport, req, key)
	}
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		return publicnet.DialHTTP(ctx, c.Service, "443", nil, nil)
	}}
	return websiteReply(transport, req, key)
}

func websiteReply(transport http.RoundTripper, req *http.Request, key []byte) (string, error) {
	res, err := transport.RoundTrip(req)
	if err != nil {
		return "", errors.New("website request failed")
	}
	defer res.Body.Close()
	status := fmt.Sprintf("HTTP %d", res.StatusCode)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", errors.New(status)
	}
	if req.Method == "HEAD" || res.StatusCode == 204 {
		return status, nil
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxAnswer+1))
	if err != nil || len(data) > maxAnswer {
		return status + " (response withheld)", nil
	}
	// Normalize JSON escapes before checking for reflected credentials.
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if !json.Valid(data) || decoder.Decode(&value) != nil {
		return status + " (expected JSON)", nil
	}
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	if enc.Encode(value) != nil {
		return status + " (response withheld)", nil
	}
	// Inspect the exact JSON string representation, including escaped quotes.
	var escaped bytes.Buffer
	secretEncoder := json.NewEncoder(&escaped)
	secretEncoder.SetEscapeHTML(false)
	if err := secretEncoder.Encode(string(key)); err != nil {
		return status + " (response withheld)", nil
	}
	for _, secret := range []string{
		string(key), escaped.String()[1 : escaped.Len()-2], url.QueryEscape(string(key)),
		base64.RawStdEncoding.EncodeToString(key), base64.RawURLEncoding.EncodeToString(key),
	} {
		if strings.Contains(out.String(), secret) || bytes.Contains(data, []byte(secret)) {
			return status + " (response withheld)", nil
		}
	}
	return status + "\n" + out.String(), nil
}
