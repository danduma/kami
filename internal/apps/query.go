package apps

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"kami/internal/records"
	"os"
	"path/filepath"
)

type RecordQueryResult = records.QueryResult

// QueryRecords runs a single read-only statement against this App's database.
// records(collection,id,value,deleted,position,updated_at) is the public SQL
// shape. Use json_extract(value,'$.field') for user fields and deleted=0 for
// live records. Bind values through args. The result never exceeds 1,000 rows.
func (s *Store) QueryRecords(ctx context.Context, id, query string, args ...any) (RecordQueryResult, error) {
	if !records.OneQuery(query) {
		return RecordQueryResult{Rows: [][]any{}}, ErrInvalid
	}
	s.filesMu.RLock()
	defer s.filesMu.RUnlock()
	// An empty App has a database too.
	initialized, err := s.openRecords(ctx, id)
	if err != nil {
		return RecordQueryResult{Rows: [][]any{}}, err
	}
	if err := initialized.Close(); err != nil {
		return RecordQueryResult{Rows: [][]any{}}, err
	}
	return records.Query(ctx, s.recordsPath(id), query, args...)
}

// ExportRecords writes one ZIP with source/, records.sqlite, uploads/ and
// uploads.json (the uploaded files' names and metadata). VACUUM INTO gives a
// standalone, transactionally consistent SQLite snapshot, never a live-file
// copy that might omit a journal. No source code is executed.
func (s *Store) ExportRecords(ctx context.Context, id string, out io.Writer) error {
	// Exclusive file access also prevents uploads being registered halfway
	// through the export and prevents deletion while the archive is streamed.
	s.filesMu.Lock()
	defer s.filesMu.Unlock()
	s.changeMu.Lock()
	defer s.changeMu.Unlock()
	db, err := s.openRecords(ctx, id)
	if err != nil {
		return err
	}
	defer db.Close()
	temporary, err := os.MkdirTemp("", "kami-record-snapshot-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temporary)
	snapshot := filepath.Join(temporary, "records.sqlite")
	if _, err := db.ExecContext(ctx, "VACUUM INTO ?", snapshot); err != nil {
		return err
	}
	assets := []Asset{}
	rows, err := s.db.QueryContext(ctx, "SELECT "+assetColumns+" FROM assets WHERE app_id=? ORDER BY id", id)
	if err != nil {
		return err
	}
	for rows.Next() {
		asset, err := scanAsset(rows)
		if err != nil {
			rows.Close()
			return err
		}
		assets = append(assets, asset)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	z := zip.NewWriter(out)
	finish := func(err error) error { return errors.Join(err, z.Close()) }
	if err := zipRecordFile(ctx, z, snapshot, "records.sqlite"); err != nil {
		return finish(err)
	}
	entry, err := z.Create("uploads.json")
	if err != nil {
		return finish(err)
	}
	if err := json.NewEncoder(entry).Encode(assets); err != nil {
		return finish(err)
	}
	for _, tree := range []struct{ root, prefix string }{
		{filepath.Join(s.projectsRoot, id), "source"}, {filepath.Join(s.assetRoot, id), "uploads"},
	} {
		err := filepath.WalkDir(tree.root, func(path string, d fs.DirEntry, err error) error {
			if errors.Is(err, os.ErrNotExist) && path == tree.root {
				return nil
			}
			if err != nil {
				return err
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if d.IsDir() {
				return nil
			}
			relative, err := filepath.Rel(tree.root, path)
			if err != nil {
				return err
			}
			return zipRecordFile(ctx, z, path, tree.prefix+"/"+filepath.ToSlash(relative))
		})
		if err != nil {
			return finish(err)
		}
	}
	return finish(ctx.Err())
}

func zipRecordFile(ctx context.Context, z *zip.Writer, path, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}
	header.Name = name
	header.Method = zip.Deflate
	out, err := z.CreateHeader(header)
	if err != nil {
		return err
	}
	// Archive a source symlink itself, rather than following it outside the app.
	if info.Mode()&os.ModeSymlink != 0 {
		link, err := os.Readlink(path)
		if err != nil {
			return err
		}
		_, err = io.WriteString(out, link)
		return err
	}
	if !info.Mode().IsRegular() {
		return ErrInvalid
	}
	in, err := os.Open(path)
	if err != nil {
		return err
	}
	defer in.Close()
	_, err = io.Copy(out, &recordExportReader{ctx: ctx, reader: in})
	return err
}

type recordExportReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r *recordExportReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(p)
}
