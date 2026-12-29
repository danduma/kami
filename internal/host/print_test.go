package host

import (
	"bytes"
	"os"
	"testing"
)

func TestPrintingAPage(t *testing.T) {
	if _, err := os.Stat(hostBrowser()); err != nil {
		t.Skip("needs a Chromium: ", err)
	}
	content, err := printPage(t.Context(), "<!doctype html><title>Paper</title><h1>Invoice 7</h1>")
	if err != nil || !bytes.HasPrefix(content, []byte("%PDF")) {
		t.Fatal(string(content), err)
	}
}
