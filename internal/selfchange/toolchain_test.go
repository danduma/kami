package selfchange

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestGoIsFetchedOnceAndCompared(t *testing.T) {
	var zipped bytes.Buffer
	writer := gzip.NewWriter(&zipped)
	if _, err := io.Copy(writer, archiveOf(map[string]string{"go/VERSION": GoVersion + "\ntime x\n", "go/bin/go": "a program"})); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	asked := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked++
		_, _ = w.Write(zipped.Bytes())
	}))
	defer server.Close()
	sum := sha256.Sum256(zipped.Bytes())
	tools := NewToolchain(filepath.Join(t.TempDir(), "tools"))
	tools.from, tools.sums = server.URL+"/", map[string]string{runtime.GOOS + "/" + runtime.GOARCH: strings.Repeat("0", 64)}
	if err := tools.Ensure(t.Context()); err == nil || !strings.Contains(err.Error(), "not the one") {
		t.Fatalf("another archive was accepted: %v", err)
	}
	tools.sums[runtime.GOOS+"/"+runtime.GOARCH] = hex.EncodeToString(sum[:])
	for range 2 {
		if err := tools.Ensure(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if text, err := os.ReadFile(filepath.Join(tools.Folder, "go", "bin", "go")); err != nil || string(text) != "a program" || asked != 2 {
		t.Fatalf("%q %v after %d requests", text, err, asked)
	}
	if entries, _ := os.ReadDir(tools.Folder); len(entries) != 1 {
		t.Fatalf("something stayed: %v", entries)
	}
}

func TestTheSameGoChecksAChange(t *testing.T) {
	script, err := os.ReadFile(filepath.Join("..", "..", "scripts", "ci.py"))
	if err != nil || !strings.Contains(string(script), `"GOTOOLCHAIN", "`+GoVersion+`"`) {
		t.Fatalf("scripts/ci.py names another Go than %s; change it and the checksums here together (%v)", GoVersion, err)
	}
}
