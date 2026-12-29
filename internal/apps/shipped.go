package apps

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

// Shipped is an App that comes with Kami.
type Shipped struct {
	Name  string // Its key, which never changes.
	Title string
	Files fs.FS  // The project.
	Page  string // The folder in it with the finished page.
	Again bool   // The owner wants it back after they deleted it.
}

// Ship installs an App that comes with Kami as one of the owner's own, and brings a newer
// version while the owner's is as it was installed. One that the owner deleted does not
// come back, unless Again says so. Call it for one App at a time.
func (s *Store) Ship(ctx context.Context, shipped Shipped) error {
	files, err := digestFiles(shipped.Files)
	if err != nil {
		return err
	}
	var id, build, known string
	err = s.db.QueryRowContext(ctx, "SELECT app_id,build,files FROM shipped_apps WHERE name=?", shipped.Name).Scan(&id, &build, &known)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if id != "" && shipped.Again {
		if _, err := s.Get(ctx, id); errors.Is(err, ErrNotFound) {
			id, build, known = "", "", ""
		} else if err != nil {
			return err
		}
	}
	if known == files {
		return nil
	}
	project, err := os.MkdirTemp("", "kami-shipped-")
	if err != nil {
		return err
	}
	defer removeTemporary(project)
	if err := os.CopyFS(project, shipped.Files); err != nil {
		return err
	}
	save := func(app App) error {
		_, err := s.db.ExecContext(ctx, "INSERT OR REPLACE INTO shipped_apps(name,app_id,build,files) VALUES(?,?,?,?)", shipped.Name, app.ID, app.Build, files)
		return err
	}
	if id == "" {
		_, err := s.install(ctx, shipped.Title, "other", project, filepath.Join(project, shipped.Page), false, save)
		return err
	}
	app, err := s.Get(ctx, id)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	// An undone build also counts as a change of the owner's.
	if err != nil || app.Build != build {
		return err
	}
	// Kami's own pictures of an earlier check do not count.
	if err := s.removePictures(id); err != nil {
		return err
	}
	// The new files can be there already, if publishing them failed before.
	if now, err := digestFiles(os.DirFS(app.ProjectPath)); err != nil || now != known && now != files {
		return err // Somebody is working on it.
	}
	if err := replaceFiles(app.ProjectPath, project); err != nil {
		return err
	}
	if app, err = s.PublishFiles(ctx, id, app.ProjectPath, shipped.Page); err != nil {
		return err
	}
	return save(app)
}

// replaceFiles makes folder hold exactly what is in from.
func replaceFiles(folder, from string) error {
	entries, err := os.ReadDir(folder)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := os.RemoveAll(filepath.Join(folder, entry.Name())); err != nil {
			return err
		}
	}
	return os.CopyFS(folder, os.DirFS(from))
}

// ShippedID gives the App that Ship installed under this name, or "" when there is none.
func (s *Store) ShippedID(ctx context.Context, name string) (string, error) {
	var id string
	err := s.db.QueryRowContext(ctx, "SELECT app_id FROM shipped_apps WHERE name=?", name).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err == nil {
		if _, err = s.Get(ctx, id); errors.Is(err, ErrNotFound) {
			return "", nil
		}
	}
	return id, err
}

// shipped has the name of each App that comes with Kami, by its ID.
func (s *Store) shipped(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT app_id,name FROM shipped_apps")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		names[id] = name
	}
	return names, rows.Err()
}

func digestFiles(files fs.FS) (string, error) {
	sum := sha256.New()
	err := fs.WalkDir(files, ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := fs.ReadFile(files, path)
		one := sha256.Sum256(data)
		sum.Write([]byte(path + "\x00"))
		sum.Write(one[:])
		return err
	})
	return hex.EncodeToString(sum.Sum(nil)), err
}
