package selfchange

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"kami/internal/durablefs"
)

// GoVersion is the Go that a change is made and checked with, the same as in scripts/ci.py.
const GoVersion = "go1.26.12"

var goSums = map[string]string{
	"linux/amd64": "625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f",
	"linux/arm64": "f9d17b1a3568a74cf5ff519f43de64dd6b90460fb0fc875324b3df8aba991428",
}

// Toolchain puts Go into the folder that sessions working on Kami have in their PATH.
type Toolchain struct {
	Folder string // cliagents.Folders.ChangeTools
	client *http.Client
	from   string
	sums   map[string]string
}

func NewToolchain(folder string) *Toolchain {
	return &Toolchain{folder, &http.Client{Timeout: 10 * time.Minute}, "https://go.dev/dl/", goSums}
}

// Ensure fetches it unless it is there.
func (t *Toolchain) Ensure(ctx context.Context) error {
	place := filepath.Join(t.Folder, "go")
	if version, err := os.ReadFile(filepath.Join(place, "VERSION")); err == nil && strings.HasPrefix(string(version), GoVersion+"\n") {
		return nil
	}
	want := t.sums[runtime.GOOS+"/"+runtime.GOARCH]
	if want == "" {
		return fmt.Errorf("there is no Go for %s/%s here", runtime.GOOS, runtime.GOARCH)
	}
	if err := durablefs.EnsureDirectory(t.Folder); err != nil {
		return err
	}
	fresh, err := os.MkdirTemp(t.Folder, "new-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(fresh)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, t.from+GoVersion+"."+runtime.GOOS+"-"+runtime.GOARCH+".tar.gz", nil)
	if err != nil {
		return err
	}
	response, err := t.client.Do(request)
	if err != nil {
		return fmt.Errorf("fetch Go: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch Go: %s", response.Status)
	}
	archive, err := os.CreateTemp(fresh, "archive-")
	if err != nil {
		return err
	}
	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(archive, sum), response.Body)
	if err = errors.Join(err, archive.Close()); err != nil {
		return fmt.Errorf("fetch Go: %w", err)
	}
	if got := hex.EncodeToString(sum.Sum(nil)); got != want {
		return fmt.Errorf("the Go that was fetched is not the one it should be: %s", got)
	}
	if err := unzip(archive.Name(), fresh); err != nil {
		return fmt.Errorf("unpack Go: %w", err)
	}
	if err := os.RemoveAll(place); err != nil {
		return err
	}
	return os.Rename(filepath.Join(fresh, "go"), place)
}
