package host

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// printPage makes a PDF of a page of Kami's own with the image's Chromium. Names and texts on it
// come from others, so the browser reaches no network, and the page itself forbids scripts.
func printPage(ctx context.Context, html string) ([]byte, error) {
	folder, err := os.MkdirTemp("", "print-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(folder)
	page, paper := filepath.Join(folder, "page.html"), filepath.Join(folder, "page.pdf")
	if err := os.WriteFile(page, []byte(html), 0o600); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, hostBrowser(), "--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio",
		"--host-resolver-rules=MAP * ~NOTFOUND", "--no-pdf-header-footer", "--user-data-dir="+filepath.Join(folder, "browser"), "--print-to-pdf="+paper, (&url.URL{Scheme: "file", Path: page}).String())
	cmd.Env = append(os.Environ(), "HOME="+folder, "TMPDIR="+folder)
	cmd.WaitDelay = 5 * time.Second
	said, err := cmd.CombinedOutput()
	content, missing := os.ReadFile(paper)
	if missing != nil || len(content) == 0 {
		if err == nil {
			err = missing
		}
		return nil, fmt.Errorf("the browser did not print the page: %w: %s", err, strings.TrimSpace(string(said[max(0, len(said)-500):])))
	}
	return content, nil
}
