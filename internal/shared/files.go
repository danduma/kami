package shared

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"

	"github.com/google/uuid"
	"kami/internal/durablefs"
)

// MaxFileBytes is the most that one file of a shared database has.
const MaxFileBytes = 200 << 20

var fileNumber = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

// File is a receipt, a contract or an invoice. Its number is made from its content, so the
// same file is kept once. It has the form of a UUID, like the uploads of an App, so that clients
// show both in the same way. Records point to it; it goes with no App.
type File struct {
	File  string `json:"file"`
	Name  string `json:"name"`
	Mime  string `json:"mime"`
	Bytes int64  `json:"bytes,omitempty"`
}

func (d *Database) filePath(number string) string {
	return filepath.Join(filepath.Dir(d.path), "files", number[:2], number)
}

func (d *Database) SaveFile(ctx context.Context, name, mime string, content io.Reader) (File, error) {
	folder := filepath.Join(filepath.Dir(d.path), "files")
	if err := durablefs.EnsureDirectory(folder); err != nil {
		return File{}, err
	}
	temporary, err := os.CreateTemp(folder, ".new-*")
	if err != nil {
		return File{}, err
	}
	defer os.Remove(temporary.Name())
	defer temporary.Close()
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(temporary, sum), io.LimitReader(content, MaxFileBytes+1))
	if err != nil {
		return File{}, err
	}
	if n > MaxFileBytes {
		return File{}, ErrTooLarge
	}
	if err := errors.Join(temporary.Sync(), temporary.Close()); err != nil {
		return File{}, err
	}
	digest := sum.Sum(nil)
	number := uuid.UUID(digest[:16])
	number[6], number[8] = number[6]&0x0f|0x80, number[8]&0x3f|0x80
	name = filepath.Base(name)
	file := File{File: number.String(), Name: name, Mime: mime, Bytes: n}
	path := d.filePath(file.File)
	if err := durablefs.EnsureDirectory(filepath.Dir(path)); err != nil {
		return File{}, err
	}
	if err := os.Rename(temporary.Name(), path); err != nil {
		return File{}, err
	}
	if err := durablefs.SyncDirectory(filepath.Dir(path)); err != nil {
		return File{}, err
	}
	_, err = d.db.ExecContext(ctx, "INSERT INTO files(id,sha256,name,mime,bytes,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", file.File, hex.EncodeToString(digest), name, mime, n, now())
	return file, err
}

// OpenFile gives a kept file. The caller closes it.
func (d *Database) OpenFile(ctx context.Context, number string) (*os.File, File, error) {
	if !fileNumber.MatchString(number) {
		return nil, File{}, ErrNotFound
	}
	file := File{File: number}
	err := d.db.QueryRowContext(ctx, "SELECT name,mime,bytes FROM files WHERE id=?", number).Scan(&file.Name, &file.Mime, &file.Bytes)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, file, ErrNotFound
	}
	if err != nil {
		return nil, file, err
	}
	content, err := os.Open(d.filePath(number))
	return content, file, err
}
