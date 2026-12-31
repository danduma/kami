package controller

import (
	"compress/gzip"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
)

// Below this an answer fits into one packet anyway.
const worthCompressing = 1200

// The lists and chats of a Host, and the files of its apps. Pictures, sound and models are small already.
var compressed = map[string]bool{
	"application/json": true, "application/javascript": true, "application/wasm": true, "image/svg+xml": true,
	"text/css": true, "text/html": true, "text/javascript": true,
}

// compressAnswer makes text about four times smaller on its way to a client.
// The Host is on the same computer as the Controller, and the client can be far away.
func compressAnswer(r *http.Request, response *http.Response) {
	kind, _, _ := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if r.Method != http.MethodGet || response.StatusCode != http.StatusOK || !compressed[kind] ||
		response.Header.Get("Content-Encoding") != "" || r.Header.Get("Range") != "" ||
		(response.ContentLength >= 0 && response.ContentLength < worthCompressing) || !acceptsGzip(r) {
		return
	}
	response.Header.Set("Content-Encoding", "gzip")
	response.Header.Add("Vary", "Accept-Encoding")
	response.Header.Del("Content-Length")
	if tag := response.Header.Get("ETag"); tag != "" && !strings.HasPrefix(tag, "W/") {
		response.Header.Set("ETag", "W/"+tag)
	}
	response.ContentLength = -1
	plain := response.Body
	reader, writer := io.Pipe()
	response.Body = struct {
		io.Reader
		io.Closer
	}{reader, closer(func() error { _ = reader.Close(); return plain.Close() })}
	go func() {
		packed := gzip.NewWriter(writer)
		_, err := io.Copy(packed, plain)
		if err == nil {
			err = packed.Close()
		}
		_ = writer.CloseWithError(err)
	}()
}

type closer func() error

func (c closer) Close() error { return c() }

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(strings.Join(r.Header.Values("Accept-Encoding"), ","), ",") {
		name, quality, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		q, ok := strings.CutPrefix(strings.TrimSpace(quality), "q=")
		if !ok {
			return true
		}
		value, err := strconv.ParseFloat(q, 64)
		return err == nil && value > 0
	}
	return false
}
