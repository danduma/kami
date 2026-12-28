// Package selfchange is the Host's part in changing Kami itself.
package selfchange

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"kami/internal/keeper/protocol"
)

// ErrNoKeeper says that this installation has no recovery service, so Kami cannot be changed.
var ErrNoKeeper = errors.New("this installation of Kami has no recovery service")

// Keeper asks the recovery service for one account's versions.
type Keeper struct {
	folder string
	client *http.Client
}

// NewKeeper uses the folder that the recovery service shares with this Host.
func NewKeeper(folder string) *Keeper {
	return &Keeper{folder: folder, client: &http.Client{Transport: &http.Transport{
		DisableKeepAlives: true, // The service can be replaced at any time.
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(folder, protocol.Socket))
		},
	}}}
}

func (k *Keeper) Status(ctx context.Context) (protocol.Status, error) {
	var status protocol.Status
	return status, k.call(ctx, http.MethodGet, "status", nil, &status)
}

// Install begins to switch to a version. The Host that asks ends with it.
func (k *Keeper) Install(ctx context.Context, version string) error {
	return k.call(ctx, http.MethodPost, "install", protocol.Choice{Version: version}, nil)
}

func (k *Keeper) Keep(ctx context.Context, version string) error {
	return k.call(ctx, http.MethodPost, "keep", protocol.Choice{Version: version}, nil)
}

func (k *Keeper) Back(ctx context.Context) error {
	return k.call(ctx, http.MethodPost, "back", nil, nil)
}

// Choose begins to go to a version that was there before. The Host that asks ends with it.
func (k *Keeper) Choose(ctx context.Context, version string) error {
	return k.call(ctx, http.MethodPost, "choose", protocol.Choice{Version: version}, nil)
}

// Look asks now whether there is a newer release. Status then has it.
func (k *Keeper) Look(ctx context.Context) error {
	return k.call(ctx, http.MethodPost, "look", nil, nil)
}

// Update begins to fetch a newer release and to try it. It becomes a version of its own.
func (k *Keeper) Update(ctx context.Context, release string) error {
	err := k.call(ctx, http.MethodPost, "update", protocol.Choice{Version: release}, nil)
	if err != nil && err.Error() == ErrAnother.Error() {
		return ErrAnother
	}
	return err
}

// Source gives the source of the installed release as a tar archive, or that of a newer one
// that was fetched.
func (k *Keeper) Source(ctx context.Context, release string) (io.ReadCloser, error) {
	response, err := k.send(ctx, http.MethodGet, "source?release="+url.QueryEscape(release), nil)
	if err != nil {
		return nil, err
	}
	return response.Body, nil
}

// ErrAnother says that the service makes another version now.
var ErrAnother = errors.New("another version is being made")

// Build sends the source of a version to be checked and built. Status tells how far it is.
func (k *Keeper) Build(ctx context.Context, version, title string, anyway bool, on, archive string) error {
	file, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer file.Close()
	query := url.Values{"version": {version}, "title": {title}}
	if anyway {
		query.Set("anyway", "1")
	}
	if on != "" { // a newer release that was fetched
		query.Set("on", on)
	}
	response, err := k.send(ctx, http.MethodPost, "build?"+query.Encode(), file)
	if err != nil {
		if err.Error() == ErrAnother.Error() {
			return ErrAnother
		}
		return err
	}
	return response.Body.Close()
}

// StopBuild ends the work on a version of this account.
func (k *Keeper) StopBuild(ctx context.Context) error {
	return k.call(ctx, http.MethodPost, "build/stop", nil, nil)
}

func (k *Keeper) call(ctx context.Context, method, path string, in, out any) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	response, err := k.send(ctx, method, path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 8<<20))
	if err != nil || out == nil {
		return err
	}
	return json.Unmarshal(data, out)
}

// send returns an answer that is not an error. The caller closes its body.
func (k *Keeper) send(ctx context.Context, method, path string, body io.Reader) (*http.Response, error) {
	// The service writes a new token whenever it starts.
	token, err := os.ReadFile(filepath.Join(k.folder, protocol.Token))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNoKeeper
	}
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://keeper/v1/"+path, body)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
	response, err := k.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("the recovery service does not answer: %w", err)
	}
	if response.StatusCode < 300 {
		return response, nil
	}
	defer response.Body.Close()
	var problem protocol.Problem
	if json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&problem) != nil || problem.Error == "" {
		problem.Error = response.Status
	}
	return nil, errors.New(problem.Error)
}
