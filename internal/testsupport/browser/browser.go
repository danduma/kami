// Package browser finds the Chromium that tests may start.
package browser

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
)

// Chromium is the path of a browser on this computer, or empty if there is none. The one that
// Playwright downloaded comes before Google Chrome: on macOS even a headless Chrome is an app
// of its own, which pushes the icons in the Dock aside at every start.
func Chromium() string {
	paths := []string{os.Getenv("AGENT_BROWSER_EXECUTABLE_PATH"), "/usr/bin/chromium"}
	if home, err := os.UserHomeDir(); err == nil {
		for _, cache := range []string{"Library/Caches", ".cache"} {
			found, _ := filepath.Glob(filepath.Join(home, cache, "ms-playwright", "chromium_headless_shell-*", "*", "chrome-headless-shell"))
			// The newest first: a longer number is a higher one.
			slices.SortFunc(found, func(a, b string) int { return cmp.Or(len(b)-len(a), cmp.Compare(b, a)) })
			paths = append(paths, found...)
		}
	}
	paths = append(paths, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
	for _, path := range paths {
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path
		}
	}
	return ""
}
