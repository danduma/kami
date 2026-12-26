package models

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func recording(rate int, samples []int16) []byte {
	var out bytes.Buffer
	put := func(values ...any) {
		for _, value := range values {
			_ = binary.Write(&out, binary.LittleEndian, value)
		}
	}
	put([]byte("RIFF"), uint32(36+len(samples)*2), []byte("WAVEfmt "), uint32(16), uint16(1), uint16(1), uint32(rate), uint32(rate*2), uint16(2), uint16(16), []byte("data"), uint32(len(samples)*2), samples)
	return out.Bytes()
}

func TestOnlyTheAgreedFormatIsRead(t *testing.T) {
	if samples, err := pcm(recording(SampleRate, []int16{1, 2, 3})); err != nil || len(samples) != 6 {
		t.Errorf("%v %v", samples, err)
	}
	for name, wav := range map[string][]byte{"rate": recording(48000, []int16{1}), "short": []byte("RIFF"), "none": nil, "cut": recording(SampleRate, nil)[:30]} {
		if _, err := pcm(wav); err == nil {
			t.Errorf("%s was read", name)
		}
	}
}

func TestLongRecordingsAreCutInAPause(t *testing.T) {
	samples := make([]byte, 25*SampleRate*2)
	for i := 0; i < len(samples); i += 2 {
		if second := float64(i) / 2 / SampleRate; second < 8 || second > 8.5 {
			binary.LittleEndian.PutUint16(samples[i:], 8000)
		}
	}
	pieces, total := split(samples, 10), 0
	for _, piece := range pieces {
		total += len(piece)
		if len(piece) > 10*SampleRate*2 || len(piece)%2 != 0 {
			t.Errorf("piece of %d bytes", len(piece))
		}
	}
	if at := float64(len(pieces[0])) / 2 / SampleRate; at < 8 || at > 8.5 || total != len(samples) {
		t.Errorf("cut at %.2f s, %d of %d bytes", at, total, len(samples))
	}
	if got := joinPieces([]string{" Hello. ", "", "World."}) + joinPieces([]string{"你好。", "世界"}); got != "Hello. World.你好。世界" {
		t.Error(got)
	}
}

// shop serves one small model and drops each connection halfway if asked to.
func shop(t *testing.T, content string, sum string, drop *atomic.Bool) *Engine {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		from := 0
		_, _ = fmt.Sscanf(r.Header.Get("Range"), "bytes=%d-", &from)
		w.Header().Set("Content-Length", fmt.Sprint(len(content)-from))
		if from > 0 {
			w.WriteHeader(http.StatusPartialContent)
		} else if drop.Load() {
			_, _ = w.Write([]byte(content[:len(content)/2]))
			w.(http.Flusher).Flush()
			panic(http.ErrAbortHandler)
		}
		_, _ = w.Write([]byte(content[from:]))
	}))
	t.Cleanup(server.Close)
	script := filepath.Join(t.TempDir(), "recognize.mjs")
	// Stands in for sherpa-onnx: it says which file it was given and how much it heard.
	if err := os.WriteFile(script, []byte(`import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
let words
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.config) words = readFileSync(message.config.modelConfig.nested.model, 'utf8').slice(0, 5)
  console.log(JSON.stringify(message.config ? { ready: true } : { texts: message.pieces.map(piece => words + Buffer.from(piece, 'base64').length) }))
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	e := Open(filepath.Join(t.TempDir(), "models"), script)
	t.Cleanup(e.Close)
	e.server, e.retry = server.URL, time.Millisecond
	e.catalog = []model{{id: "small", repository: "a/b", revision: "0123456789abcdef", piece: time.Second,
		files: []file{{"model.onnx", int64(len(content)), sum}}, config: map[string]any{"nested": map[string]any{"model": "model.onnx"}}}}
	return e
}

func wait(t *testing.T, e *Engine) Info {
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if !e.Busy() {
			return e.List()[0]
		}
	}
	t.Fatal("the download did not end")
	return Info{}
}

func TestModelIsDownloadedDespiteADropUsedAndRemoved(t *testing.T) {
	content := strings.Repeat("weights ", 100_000)
	sum := sha256.Sum256([]byte(content))
	drop := &atomic.Bool{}
	drop.Store(true)
	e := shop(t, content, hex.EncodeToString(sum[:]), drop)
	wav := recording(SampleRate, make([]int16, 100))
	if _, err := e.Transcribe(t.Context(), "small", wav); err == nil {
		t.Fatal("transcribed without the model")
	}
	if err := e.Download("small"); err != nil {
		t.Fatal(err)
	}
	if info := wait(t, e); !info.Installed || info.Failure != "" {
		t.Fatalf("%+v", info)
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("needs node")
	}
	for range 2 {
		if text, err := e.Transcribe(t.Context(), "small", wav); err != nil || text != "weigh200" {
			t.Fatalf("%q %v", text, err)
		}
	}
	if err := e.Remove(t.Context(), "small"); err != nil || e.Installed("small") {
		t.Fatalf("removed: %v", err)
	}
}

func TestDamagedDownloadIsNotInstalled(t *testing.T) {
	e := shop(t, "something else", strings.Repeat("0", 64), &atomic.Bool{})
	if err := e.Download("small"); err != nil {
		t.Fatal(err)
	}
	if info := wait(t, e); info.Installed || info.Failure != "corrupt" {
		t.Errorf("%+v", info)
	}
	if left, _ := os.ReadDir(e.root); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
}
