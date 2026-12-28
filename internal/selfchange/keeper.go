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
	return &Keeper{folder: folder, client: &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{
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

func (k *Keeper) call(ctx context.Context, method, path string, in, out any) error {
	// The service writes a new token whenever it starts.
	token, err := os.ReadFile(filepath.Join(k.folder, protocol.Token))
	if errors.Is(err, fs.ErrNotExist) {
		return ErrNoKeeper
	}
	if err != nil {
		return err
	}
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://keeper/v1/"+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
	response, err := k.client.Do(request)
	if err != nil {
		return fmt.Errorf("the recovery service does not answer: %w", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 8<<20))
	if err != nil {
		return err
	}
	if response.StatusCode >= 300 {
		var problem protocol.Problem
		if json.Unmarshal(data, &problem) != nil || problem.Error == "" {
			problem.Error = response.Status
		}
		return errors.New(problem.Error)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(data, out)
}
