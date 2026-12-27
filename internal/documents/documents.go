// Package documents lists the files that Kami made for its owner, from every chat and
// every agent. The files stay where they were made; this only remembers where that is.
package documents

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"kami/harness/clock"
	sessionformat "kami/harness/session"
	"kami/internal/agentfs"
	"kami/internal/durablefs"
	"kami/internal/localstate"
)

// maxDocuments bounds the list. The oldest leave it first; their files stay.
const maxDocuments = 5000

// MaxText is the size of the largest text that can be written in.
const MaxText = 2 << 20

var (
	ErrNotFound    = errors.New("not_found")
	ErrChanged     = errors.New("document_changed")
	ErrNotEditable = errors.New("document_not_editable")
)

type record struct {
	ID          string `json:"id"`
	Folder      string `json:"folder"` // The working folder it was made in, and must still be inside of.
	Path        string `json:"path"`   // Within the folder.
	Description string `json:"description,omitempty"`
	Chat        string `json:"chat,omitempty"`
	At          int64  `json:"at"` // When it was last handed over.
}

type state struct {
	Documents []record `json:"documents"`
	// Collected is set once the files from before this list existed are in it.
	Collected bool `json:"collected"`
}

type Document struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Path        string `json:"path,omitempty"` // On the Host.
	Description string `json:"description,omitempty"`
	Size        int64  `json:"size,omitempty"`
	// UpdatedAt is when the file was handed over, or changed since.
	UpdatedAt int64  `json:"updatedAt"`
	Chat      string `json:"chat,omitempty"` // Empty if the owner cannot open that chat.
	ChatTitle string `json:"chatTitle,omitempty"`
	Topic     string `json:"topic,omitempty"`

	// These are of a file in a connected account, which is opened at its service.
	Location string `json:"location,omitempty"`
	URL      string `json:"url,omitempty"`
	Author   string `json:"author,omitempty"`
}

// Location is a connected account that keeps files.
type Location struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Account  string `json:"account,omitempty"`
	Updating bool   `json:"updating,omitempty"`
	Problem  bool   `json:"problem,omitempty"` // Its files may be out of date.
}

// Connected gives the files of the connected accounts, the newest first.
type Connected interface {
	Places() ([]Location, error)
	Files(ctx context.Context, places []string, limit int) ([]Document, error)
}

type Store struct {
	mu      sync.Mutex
	path    string
	state   state
	writing sync.Mutex
}

func Open(path string) (*Store, error) {
	s := &Store{path: path}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &s.state); err != nil {
		return nil, fmt.Errorf("read the documents: %w", err)
	}
	return s, nil
}

// ID is that of the document at this full path.
func ID(path string) string {
	digest := sha256.Sum256([]byte(path))
	return hex.EncodeToString(digest[:16])
}

// Delivery is one time that files were handed over.
type Delivery struct {
	Chat   string
	Folder string
	At     int64 // Unix milliseconds. Now, if zero.
	Files  []sessionformat.PresentedFile
}

// Add remembers delivered files. A file that is delivered again moves to the top.
func (s *Store) Add(deliveries ...Delivery) error { return s.add(false, deliveries) }

// Collect adds what was delivered before this list existed. It happens once.
func (s *Store) Collect(deliveries []Delivery) error { return s.add(true, deliveries) }

func (s *Store) Collected() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state.Collected
}

func (s *Store) add(collected bool, deliveries []Delivery) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := state{Documents: slices.Clone(s.state.Documents), Collected: s.state.Collected || collected}
	at := make(map[string]int, len(next.Documents))
	for i, row := range next.Documents {
		at[row.ID] = i
	}
	for _, delivery := range deliveries {
		folder := filepath.Clean(delivery.Folder)
		for _, file := range delivery.Files {
			path, relative, err := agentfs.PresentedPath(folder, folder, file.Path)
			if err != nil {
				continue
			}
			row := record{ID: ID(path), Folder: folder, Path: relative, Chat: delivery.Chat,
				Description: strings.TrimSpace(file.Description), At: cmp.Or(delivery.At, clock.Now().UnixMilli())}
			if i, known := at[row.ID]; !known {
				at[row.ID] = len(next.Documents)
				next.Documents = append(next.Documents, row)
			} else if row.At >= next.Documents[i].At {
				next.Documents[i] = row
			}
		}
	}
	slices.SortStableFunc(next.Documents, func(a, b record) int { return cmp.Compare(b.At, a.At) })
	next.Documents = next.Documents[:min(len(next.Documents), maxDocuments)]
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(s.path)); err != nil {
		return err
	}
	if err := localstate.WritePrivate(s.path, data); err != nil {
		return err
	}
	s.state = next
	return nil
}

// Recent gives the documents whose files are still there, the newest first.
func (s *Store) Recent() []Document {
	s.mu.Lock()
	rows := slices.Clone(s.state.Documents)
	s.mu.Unlock()
	recent := []Document{}
	for _, row := range rows {
		file, info, err := agentfs.OpenPresented(row.Folder, row.Path)
		if err != nil {
			if !errors.Is(err, os.ErrNotExist) {
				slog.Warn("a document cannot be read", "error", err)
			}
			continue
		}
		_ = file.Close()
		recent = append(recent, Document{ID: row.ID, Name: filepath.Base(row.Path), Path: filepath.Join(row.Folder, row.Path),
			Description: row.Description, Size: info.Size(), UpdatedAt: max(row.At, info.ModTime().UnixMilli()), Chat: row.Chat})
	}
	slices.SortStableFunc(recent, func(a, b Document) int { return cmp.Compare(b.UpdatedAt, a.UpdatedAt) })
	return recent
}

func (s *Store) find(id string) (record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	at := slices.IndexFunc(s.state.Documents, func(row record) bool { return row.ID == id })
	if at < 0 {
		return record{}, ErrNotFound
	}
	return s.state.Documents[at], nil
}

func (s *Store) open(id string) (*os.File, os.FileInfo, error) {
	row, err := s.find(id)
	if err != nil {
		return nil, nil, err
	}
	return agentfs.OpenPresented(row.Folder, row.Path)
}

// Editable tells whether the owner can write in a file of this name.
func Editable(name string) bool {
	extension := strings.ToLower(filepath.Ext(name))
	return extension == ".md" || extension == ".markdown"
}

// read returns a text that can be written in, and its version.
func (s *Store) read(id string) ([]byte, string, error) {
	file, info, err := s.open(id)
	if err != nil {
		return nil, "", err
	}
	defer file.Close()
	if !Editable(info.Name()) || info.Size() > MaxText {
		return nil, "", ErrNotEditable
	}
	data, err := io.ReadAll(io.LimitReader(file, MaxText+1))
	if err == nil && !utf8.Valid(data) {
		err = ErrNotEditable
	}
	return data, version(data), err
}

func version(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:16])
}

// Write puts what the owner wrote into the file, if that still is what they began
// with: an agent can have changed it meanwhile. It returns the new version.
func (s *Store) Write(id, began string, data []byte) (string, error) {
	if len(data) > MaxText || !utf8.Valid(data) {
		return "", ErrNotEditable
	}
	s.writing.Lock()
	defer s.writing.Unlock()
	_, current, err := s.read(id)
	if err != nil {
		return "", err
	}
	if current == version(data) {
		return current, nil // An answer got lost, and the client sends it again.
	}
	if current != began {
		return "", ErrChanged
	}
	row, err := s.find(id)
	if err != nil {
		return "", err
	}
	if err := agentfs.ReplacePresented(row.Folder, row.Path, data); err != nil {
		return "", err
	}
	return version(data), nil
}
