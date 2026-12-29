// Package shared keeps databases that belong to the owner and not to one App. Several Apps,
// their jobs, plugins and Kami use the same records, such as the customers of a company.
//
// A database is a folder: records.sqlite and files/. The Host answers searches, lists and
// sums, so that no client needs a copy of everything.
package shared

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/durablefs"
	"kami/internal/records"

	_ "modernc.org/sqlite"
)

const (
	MaxBytes       = 1 << 30
	MaxRecordBytes = 256 << 10
	// OutsideHistory is how long changes of records from outside systems are kept. Those
	// systems have a history of their own.
	OutsideHistory = 30 * 24 * time.Hour
)

var (
	ErrNotFound       = errors.New("shared_not_found")
	ErrFull           = errors.New("shared_storage_full")
	ErrTooLarge       = errors.New("shared_record_too_large")
	ErrChangeConflict = errors.New("shared_change_id_reused")
	ErrLocked         = errors.New("shared_record_locked")
	ErrInvalid        = errors.New("shared_record_invalid")
	ErrUnknownCommand = errors.New("shared_unknown_command")
)

// Invalid says which record and field do not fit, and why. The words are for a person or a model.
type Invalid struct {
	Code       error  `json:"-"`
	Collection string `json:"collection,omitempty"`
	ID         string `json:"id,omitempty"`
	Field      string `json:"field,omitempty"`
	Reason     string `json:"reason"`
}

func (e *Invalid) Unwrap() error { return e.Code }
func (e *Invalid) Error() string {
	where := strings.Join(slices.DeleteFunc([]string{e.Collection, e.ID, e.Field}, func(s string) bool { return s == "" }), " · ")
	if where == "" {
		return e.Reason
	}
	return where + ": " + e.Reason
}

func invalid(collection, id, field, reason string) error {
	return &Invalid{Code: ErrInvalid, Collection: collection, ID: id, Field: field, Reason: reason}
}

// Refuse is for commands: something in their input does not work, in words that can be shown.
func Refuse(format string, args ...any) error {
	return &Invalid{Code: ErrInvalid, Reason: fmt.Sprintf(format, args...)}
}

// Author is who made a change, for the history.
type Author struct {
	Kind string `json:"kind"`           // owner, app, job, kami or plugin
	Name string `json:"name,omitempty"` // The title of the App, the name of the plugin or person.
	App  string `json:"app,omitempty"`
	Chat string `json:"chat,omitempty"`
}

type Record struct {
	Collection string          `json:"collection"`
	ID         string          `json:"id"`
	Value      json.RawMessage `json:"value"`
	Deleted    bool            `json:"deleted"`
	Position   int64           `json:"position"`
	UpdatedAt  string          `json:"updatedAt"`
}

// Read puts the value of the record in v.
func (r Record) Read(v any) error { return json.Unmarshal(r.Value, v) }

// Change of a database, for clients. Without collections everything may be different.
type Change struct {
	Name        string   `json:"name"`
	Position    int64    `json:"position"`
	Collections []string `json:"collections,omitempty"`
}

type Store struct {
	root     string
	mu       sync.Mutex
	open     map[string]*Database
	commands map[string]map[string]Command
	tell     []func(Change)
}

func New(root string) *Store {
	return &Store{root: root, open: map[string]*Database{}, commands: map[string]map[string]Command{}}
}

// OnChange adds somebody who hears of each saved change. Call it before the first one.
func (s *Store) OnChange(tell func(Change)) { s.tell = append(s.tell, tell) }

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var err error
	for name, d := range s.open {
		err = errors.Join(err, d.db.Close())
		delete(s.open, name)
	}
	return err
}

var databaseName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

func (s *Store) folder(name string) string { return filepath.Join(s.root, name) }

// Names are the databases there are.
func (s *Store) Names() ([]string, error) {
	entries, err := os.ReadDir(s.root)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	names := []string{}
	for _, entry := range entries {
		if _, err := os.Stat(filepath.Join(s.root, entry.Name(), "records.sqlite")); entry.IsDir() && databaseName.MatchString(entry.Name()) && err == nil {
			names = append(names, entry.Name())
		}
	}
	return names, nil
}

func (s *Store) Has(name string) bool {
	_, err := os.Stat(filepath.Join(s.folder(name), "records.sqlite"))
	return databaseName.MatchString(name) && err == nil
}

// Get opens a database that exists.
func (s *Store) Get(ctx context.Context, name string) (*Database, error) {
	if !s.Has(name) {
		return nil, ErrNotFound
	}
	return s.database(ctx, name)
}

// Make opens a database, and makes it if it is not there.
func (s *Store) Make(ctx context.Context, name string) (*Database, error) {
	if !databaseName.MatchString(name) {
		return nil, invalid("", "", "", "the name of a database has small letters, digits and dashes")
	}
	if err := durablefs.EnsureDirectory(s.folder(name)); err != nil {
		return nil, err
	}
	return s.database(ctx, name)
}

func (s *Store) database(ctx context.Context, name string) (*Database, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d := s.open[name]; d != nil {
		return d, nil
	}
	path := filepath.Join(s.folder(name), "records.sqlite")
	u := url.URL{Scheme: "file", Path: path}
	q := u.Query()
	for _, pragma := range []string{"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(FULL)", "foreign_keys(1)"} {
		q.Add("_pragma", pragma)
	}
	q.Set("_txlock", "immediate")
	u.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	d := &Database{Name: name, store: s, db: db, path: path}
	if err := d.prepare(ctx); err != nil {
		db.Close()
		return nil, err
	}
	s.open[name] = d
	return d, nil
}

const schema = `
CREATE TABLE IF NOT EXISTS meta(name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS definitions(collection TEXT NOT NULL, layer TEXT NOT NULL CHECK(layer IN ('kami','owner')), definition TEXT NOT NULL, PRIMARY KEY(collection,layer));
CREATE TABLE IF NOT EXISTS records(
 n INTEGER PRIMARY KEY, collection TEXT NOT NULL, id TEXT NOT NULL,
 value TEXT NOT NULL CHECK(json_valid(value) AND json_type(value)='object'),
 deleted INTEGER NOT NULL CHECK(deleted IN (0,1)), position INTEGER NOT NULL,
 updated_at TEXT NOT NULL, UNIQUE(collection,id));
CREATE TABLE IF NOT EXISTS changes(
 position INTEGER PRIMARY KEY AUTOINCREMENT, change_id TEXT NOT NULL UNIQUE, request TEXT NOT NULL,
 collection TEXT NOT NULL, id TEXT NOT NULL, operation TEXT NOT NULL, value TEXT NOT NULL,
 author TEXT NOT NULL, command TEXT NOT NULL DEFAULT '', outside INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS changes_record ON changes(collection,id,position);
CREATE INDEX IF NOT EXISTS changes_outside ON changes(updated_at) WHERE outside=1;
CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, command TEXT NOT NULL, input TEXT NOT NULL, output TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(words, tokenize="unicode61 remove_diacritics 2");
`

// Database is one shared database. Writes happen one after the other.
type Database struct {
	Name  string
	store *Store
	db    *sql.DB
	path  string
	write sync.Mutex

	definedMu sync.RWMutex
	defined   map[string]Definition
	pruned    time.Time
}

func (d *Database) prepare(ctx context.Context) error {
	if _, err := d.db.ExecContext(ctx, schema); err != nil {
		return storageError(err)
	}
	var pageSize int64
	if err := d.db.QueryRowContext(ctx, "PRAGMA page_size").Scan(&pageSize); err != nil {
		return err
	}
	if _, err := d.db.ExecContext(ctx, fmt.Sprintf("PRAGMA max_page_count=%d", MaxBytes/pageSize)); err != nil {
		return err
	}
	return d.readDefinitions(ctx)
}

func storageError(err error) error {
	var sqliteError interface{ Code() int }
	if errors.As(err, &sqliteError) && sqliteError.Code()&255 == 13 {
		return errors.Join(ErrFull, err)
	}
	return err
}

func now() string { return clock.Now().UTC().Format("2006-01-02T15:04:05.000000Z") }

type querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func (d *Database) layers(ctx context.Context, db querier) (map[string][2]*Definition, error) {
	rows, err := db.QueryContext(ctx, "SELECT layer,definition FROM definitions ORDER BY collection")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	layers := map[string][2]*Definition{}
	for rows.Next() {
		var layer, raw string
		var definition Definition
		if err := rows.Scan(&layer, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(raw), &definition); err != nil {
			return nil, err
		}
		both := layers[definition.Collection]
		if layer == "kami" {
			both[0] = &definition
		} else {
			both[1] = &definition
		}
		layers[definition.Collection] = both
	}
	return layers, rows.Err()
}

func (d *Database) readDefinitions(ctx context.Context) error {
	layers, err := d.layers(ctx, d.db)
	if err != nil {
		return err
	}
	defined := map[string]Definition{}
	for name, both := range layers {
		defined[name] = over(both[0], both[1])
	}
	d.definedMu.Lock()
	d.defined = defined
	d.definedMu.Unlock()
	return nil
}

func (d *Database) definition(name string) (Definition, bool) {
	d.definedMu.RLock()
	defer d.definedMu.RUnlock()
	definition, there := d.defined[name]
	return definition, there
}

// Definitions are those of all collections, by name.
func (d *Database) Definitions() []Definition {
	d.definedMu.RLock()
	defer d.definedMu.RUnlock()
	all := make([]Definition, 0, len(d.defined))
	for _, definition := range d.defined {
		all = append(all, definition)
	}
	slices.SortFunc(all, func(a, b Definition) int { return strings.Compare(a.Collection, b.Collection) })
	return all
}

// Install saves Kami's own definitions. A new version may change the records once, through
// update; a copy of the database is made before that.
func (d *Database) Install(ctx context.Context, version int, definitions []Definition, update func(ctx context.Context, tx *Tx, from int) error) error {
	d.write.Lock()
	defer d.write.Unlock()
	from := 0
	if err := d.db.QueryRowContext(ctx, "SELECT CAST(value AS INTEGER) FROM meta WHERE name='version'").Scan(&from); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if from >= version {
		return nil
	}
	for _, definition := range definitions {
		if err := definition.check(nil); err != nil {
			return err
		}
	}
	if from > 0 && update != nil {
		if err := d.copyBefore(ctx, from); err != nil {
			return err
		}
	}
	return d.redefine(ctx, func(tx *Tx) error {
		for _, definition := range definitions {
			if err := tx.saveDefinition(ctx, "kami", definition); err != nil {
				return err
			}
		}
		if err := tx.reload(ctx); err != nil {
			return err
		}
		if from > 0 && update != nil {
			if err := update(ctx, tx, from); err != nil {
				return err
			}
		}
		_, err := tx.sql.ExecContext(ctx, "INSERT INTO meta(name,value) VALUES('version',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", fmt.Sprint(version))
		return err
	})
}

func (d *Database) copyBefore(ctx context.Context, version int) error {
	path := filepath.Join(filepath.Dir(d.path), fmt.Sprintf("before-update-%d.sqlite", version))
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err // Left by an update that did not finish.
	}
	_, err := d.db.ExecContext(ctx, "VACUUM INTO ?", path)
	return err
}

// Define saves the owner's layer of one collection: fields that are added or changed. Other
// fields of the owner stay, and nothing that a record holds is touched.
func (d *Database) Define(ctx context.Context, wanted Definition) (Definition, error) {
	d.write.Lock()
	defer d.write.Unlock()
	layers, err := d.layers(ctx, d.db)
	if err != nil {
		return Definition{}, err
	}
	base, own := layers[wanted.Collection][0], layers[wanted.Collection][1]
	next := Definition{Collection: wanted.Collection}
	if own != nil {
		next = *own
	}
	if wanted.Title != "" {
		next.Title = wanted.Title
	}
	if wanted.About != "" {
		next.About = wanted.About
	}
	known := next
	if base != nil {
		known.Fields = slices.Concat(base.Fields, next.Fields)
	}
	next.Fields = slices.Clone(next.Fields)
	for _, f := range wanted.Fields {
		f.Own = false
		if is, there := known.field(f.Name); there && f.Kind != "" && (f.Kind != is.Kind || f.Many != is.Many) && is.Kind != "" {
			return Definition{}, invalid(wanted.Collection, "", f.Name, "there is such a field already, of the kind "+is.Kind+". Use it, or take another name")
		}
		at := slices.IndexFunc(next.Fields, func(is Field) bool { return is.Name == f.Name })
		if at < 0 {
			next.Fields = append(next.Fields, f)
			continue
		}
		if f.Kind == "" { // Only what is said changes.
			is := next.Fields[at]
			if f.Title != "" {
				is.Title = f.Title
			}
			if f.Place != "" {
				is.Place = f.Place
			}
			is.Choices, is.Hidden = append(slices.Clone(is.Choices), f.Choices...), f.Hidden
			f = is
		}
		next.Fields[at] = f
	}
	if err := next.check(base); err != nil {
		return Definition{}, err
	}
	err = d.redefine(ctx, func(tx *Tx) error { return errors.Join(tx.saveDefinition(ctx, "owner", next), tx.reload(ctx)) })
	if err != nil {
		return Definition{}, err
	}
	made, _ := d.definition(wanted.Collection)
	return made, nil
}

// redefine changes definitions with everything that is made from them. It needs write.
func (d *Database) redefine(ctx context.Context, change func(*Tx) error) error {
	raw, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer raw.Rollback()
	tx := &Tx{Database: d, sql: raw, author: Author{Kind: "kami"}, trusted: true, touched: map[string]bool{}}
	if err := change(tx); err != nil {
		return storageError(err)
	}
	for _, definition := range tx.defined {
		if err := tx.derive(ctx, definition); err != nil {
			return storageError(err)
		}
	}
	if err := raw.Commit(); err != nil {
		return storageError(err)
	}
	d.definedMu.Lock()
	d.defined = tx.defined
	d.definedMu.Unlock()
	d.announce(Change{Name: d.Name, Position: tx.position})
	return nil
}

func (d *Database) announce(change Change) {
	for _, tell := range d.store.tell {
		tell(change)
	}
}

// Query runs one SELECT. Every collection is a view with its fields as columns, so
// `SELECT name FROM parties` works; amounts have a second column, such as total_currency.
func (d *Database) Query(ctx context.Context, query string, args ...any) (records.QueryResult, error) {
	return records.Query(ctx, d.path, query, args...)
}

// Snapshot writes a consistent copy of the records to path, for an export.
func (d *Database) Snapshot(ctx context.Context, path string) error {
	_, err := d.db.ExecContext(ctx, "VACUUM INTO ?", path)
	return err
}
