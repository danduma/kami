package models

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
	"kami/internal/speech/failure"
)

const (
	attempts = 5
	stall    = time.Minute
	spare    = 500 << 20 // left free, so that a model never fills the disk
	partial  = ".download-"
)

// Info is what clients see of a model.
type Info struct {
	ID         string `json:"id"`
	Bytes      int64  `json:"bytes"`
	Installed  bool   `json:"installed"`
	Downloaded *int64 `json:"downloaded,omitempty"` // set during the download
	Failure    string `json:"failure,omitempty"`    // of the last download
}

type download struct {
	cancel   context.CancelFunc
	received int64
	done     chan struct{}
}

// Store holds the models on the Host's data volume.
type Store struct {
	root, server string
	catalog      []model
	retry        time.Duration

	mu        sync.Mutex
	life      context.Context
	end       context.CancelFunc
	downloads map[string]*download
	failures  map[string]string
}

func OpenStore(root string) *Store {
	s := &Store{root: root, server: "https://huggingface.co", catalog: catalog, retry: 2 * time.Second, downloads: map[string]*download{}, failures: map[string]string{}}
	s.life, s.end = context.WithCancel(context.Background())
	// A Host has its volume to itself, so what is unfinished was left by one that ended.
	left, _ := filepath.Glob(filepath.Join(root, partial+"*"))
	for _, folder := range left {
		_ = os.RemoveAll(folder)
	}
	return s
}

func (s *Store) find(id string) (model, bool) {
	at := slices.IndexFunc(s.catalog, func(m model) bool { return m.id == id })
	if at < 0 {
		return model{}, false
	}
	return s.catalog[at], true
}

// folder gets its name only when every file in it has been checked.
func (s *Store) folder(m model) string { return filepath.Join(s.root, m.id+"-"+m.revision[:12]) }

func (s *Store) Known(id string) bool { _, found := s.find(id); return found }

func (s *Store) Installed(id string) bool {
	m, found := s.find(id)
	if !found {
		return false
	}
	_, err := os.Stat(s.folder(m))
	return err == nil
}

func (s *Store) List() []Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	all := []Info{}
	for _, m := range s.catalog {
		info := Info{ID: m.id, Bytes: m.bytes(), Installed: s.Installed(m.id), Failure: s.failures[m.id]}
		if d := s.downloads[m.id]; d != nil {
			received := d.received
			info.Downloaded = &received
		}
		all = append(all, info)
	}
	return all
}

// Busy says that a download is under way.
func (s *Store) Busy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.downloads) > 0
}

// Download begins and returns at once; List tells how far it is and how it ended.
func (s *Store) Download(id string) error {
	m, found := s.find(id)
	if !found {
		return errors.New("unknown speech model")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.downloads[id] != nil || s.Installed(id) || s.life.Err() != nil {
		return nil
	}
	delete(s.failures, id)
	ctx, cancel := context.WithCancel(s.life)
	d := &download{cancel: cancel, done: make(chan struct{})}
	s.downloads[id] = d
	go func() {
		defer close(d.done)
		defer cancel()
		err := s.fetch(ctx, m, d)
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.downloads, id)
		if err != nil && ctx.Err() == nil {
			slog.Warn("download a speech model", "model", id, "error", err)
			s.failures[id] = failure.Code(err, failure.Network)
		}
	}()
	return nil
}

func (s *Store) cancel(id string) {
	s.mu.Lock()
	d := s.downloads[id]
	s.mu.Unlock()
	if d != nil {
		d.cancel()
		<-d.done
	}
}

// remove ends a download, or deletes the model. Nothing may be using it.
func (s *Store) remove(id string) error {
	m, found := s.find(id)
	if !found {
		return errors.New("unknown speech model")
	}
	s.cancel(id)
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.failures, id)
	return os.RemoveAll(s.folder(m))
}

func (s *Store) close() {
	s.end()
	for _, m := range s.catalog {
		s.cancel(m.id)
	}
}

func (s *Store) fetch(ctx context.Context, m model, d *download) error {
	if err := os.MkdirAll(s.root, 0o700); err != nil {
		return err
	}
	var disk unix.Statfs_t
	if err := unix.Statfs(s.root, &disk); err == nil && int64(disk.Bavail)*int64(disk.Bsize) < m.bytes()+spare {
		return failure.New(failure.DiskFull, "not enough free space for this speech model")
	}
	staging, err := os.MkdirTemp(s.root, partial+m.id+"-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)
	for _, f := range m.files {
		address := s.server + "/" + m.repository + "/resolve/" + m.revision + "/" + f.name
		if err := s.fetchFile(ctx, address, filepath.Join(staging, f.name), f, d); err != nil {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return os.Rename(staging, s.folder(m))
}

// fetchFile goes on where the connection dropped, because the files are large.
func (s *Store) fetchFile(ctx context.Context, address, target string, f file, d *download) error {
	out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer out.Close()
	written := int64(0)
	for attempt := 1; written < f.bytes; attempt++ {
		err := s.fetchPart(ctx, address, out, &written, f, d)
		if err == nil {
			break
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if failure.Code(err, failure.Network) != failure.Network || attempt >= attempts {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(s.retry * time.Duration(attempt)):
		}
	}
	if _, err := out.Seek(0, io.SeekStart); err != nil {
		return err
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, out); err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != f.sha256 {
		return failure.New(failure.Corrupt, f.name+" does not match its checksum")
	}
	return out.Sync()
}

func (s *Store) fetchPart(ctx context.Context, address string, out *os.File, written *int64, f file, d *download) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	timer := time.AfterFunc(stall, cancel)
	defer timer.Stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	if *written > 0 {
		request.Header.Set("Range", fmt.Sprintf("bytes=%d-", *written))
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusPartialContent {
		return fmt.Errorf("the download server answered %d", response.StatusCode)
	}
	if *written > 0 && response.StatusCode == http.StatusOK { // It begins again.
		s.count(d, -*written)
		*written = 0
		if err := out.Truncate(0); err != nil {
			return err
		}
	}
	buffer := make([]byte, 256<<10)
	for {
		n, readErr := response.Body.Read(buffer)
		if n > 0 {
			timer.Reset(stall)
			if *written+int64(n) > f.bytes {
				return failure.New(failure.Corrupt, f.name+" is larger than expected")
			}
			if _, err := out.WriteAt(buffer[:n], *written); err != nil {
				return err
			}
			*written += int64(n)
			s.count(d, int64(n))
		}
		if errors.Is(readErr, io.EOF) {
			if *written < f.bytes {
				return io.ErrUnexpectedEOF
			}
			return nil
		}
		if readErr != nil {
			return readErr
		}
	}
}

func (s *Store) count(d *download, bytes int64) {
	s.mu.Lock()
	d.received += bytes
	s.mu.Unlock()
}

// configOf puts the folder in front of the file names in a model's config.
func (s *Store) configOf(m model) map[string]any {
	names := map[string]bool{}
	for _, f := range m.files {
		names[f.name] = true
	}
	var resolve func(any) any
	resolve = func(value any) any {
		switch value := value.(type) {
		case string:
			if names[value] {
				return filepath.Join(s.folder(m), value)
			}
		case map[string]any:
			out := map[string]any{}
			for key, entry := range value {
				out[key] = resolve(entry)
			}
			return out
		}
		return value
	}
	return resolve(m.config).(map[string]any)
}

func joinPieces(texts []string) string {
	joined := ""
	for _, text := range texts {
		if text = strings.TrimSpace(text); text == "" {
			continue
		}
		if joined != "" && !endsUnspaced(joined) {
			joined += " "
		}
		joined += text
	}
	return joined
}
