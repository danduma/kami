package accounts

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type answers func(*http.Request) string

func (a answers) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(a(r))), Request: r}, nil
}

// The caller stops after some files, and OneDrive lists them in no order.
func TestOneDriveGivesTheNewestFilesFirst(t *testing.T) {
	service, _ := Find("microsoft")
	client := &Client{Service: service, Token: func(context.Context, string) (string, error) { return "token", nil }, Transport: answers(func(r *http.Request) string {
		if r.URL.Query().Get("page") == "2" {
			return `{"value":[{"id":"c","name":"new.bin","file":{},"lastModifiedDateTime":"2026-12-03T00:00:00Z"}]}`
		}
		return `{"value":[{"id":"a","name":"old.bin","file":{},"lastModifiedDateTime":"2026-12-01T00:00:00Z"},{"id":"b","name":"middle.bin","file":{},"lastModifiedDateTime":"2026-12-02T00:00:00Z"}],"@odata.nextLink":"https://graph.microsoft.com/v1.0/me/drive/root/delta?page=2"}`
	})}
	enough := errors.New("enough")
	var names []string
	err := listOneDrive(t.Context(), client, func(item Item) error {
		if names = append(names, item.Title); len(names) == 2 {
			return enough
		}
		return nil
	})
	if !errors.Is(err, enough) || strings.Join(names, " ") != "new.bin middle.bin" {
		t.Fatalf("%v, %v", names, err)
	}
}
