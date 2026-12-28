// Package activity shows the owner what Kami did. It merges what other parts keep, such as
// finished tasks and answered approvals, with a small log of its own for what is written
// down nowhere else: scheduled work, changes that nobody was asked about, and the sites
// where Kami filled something in.
//
// Kami does not read any of this. A tool that does would have to follow what the owner
// wants forgotten.
package activity

import (
	"cmp"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
	"kami/harness/clock"

	_ "modernc.org/sqlite"
)

// Kinds of entries.
const (
	Task      = "task"
	Approval  = "approval"
	Scheduled = "scheduled"
	Change    = "change"
	Site      = "site"
)

// States of an entry.
const (
	Done    = "done"
	Failed  = "failed"
	Unclear = "unclear" // it may or may not have been made
	Refused = "refused" // by the owner
	Stopped = "stopped"
)

// Entry is one thing that Kami did.
type Entry struct {
	ID        string `json:"id"` // the kind, a colon, and a part without a slash
	Kind      string `json:"kind"`
	At        int64  `json:"at"` // when it was over, in milliseconds
	Title     string `json:"title"`
	Text      string `json:"text,omitempty"`
	State     string `json:"state"`
	Chat      string `json:"chat,omitempty"` // empty if the chat is gone
	ChatTitle string `json:"chatTitle,omitempty"`
	Task      string `json:"task,omitempty"`
	Job       string `json:"job,omitempty"` // of a task, which decides the look of its bot
	App       string `json:"app,omitempty"`
	Message   string `json:"message,omitempty"`
	Seq       uint64 `json:"seq,omitempty"`
	// Connection is the account that it was done in, Service and Name what that is called.
	Connection string `json:"connection,omitempty"`
	Service    string `json:"service,omitempty"`
	Name       string `json:"name,omitempty"`
	Person     string `json:"person,omitempty"` // somebody else who allowed it
	Detail     string `json:"detail,omitempty"` // only when one entry is asked for
	Lesson     string `json:"lesson,omitempty"` // names what Kami learned, to undo it
	Undone     bool   `json:"undone,omitempty"` // the lesson
}

const schema = `
CREATE TABLE IF NOT EXISTS entries (
	id TEXT PRIMARY KEY, kind TEXT NOT NULL,
	at INTEGER NOT NULL, chat TEXT NOT NULL, task TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '',
	state TEXT NOT NULL DEFAULT 'done',
	connection TEXT NOT NULL DEFAULT '', service TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
	message TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS entries_at ON entries(at DESC, id DESC);
`

// Log keeps the entries that no other part keeps.
type Log struct{ db *sql.DB }

func Open(path string) (*Log, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	// Entries hold what was sent. SQLite gives its extra files the mode of this one.
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := f.Close(); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(schema); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return &Log{db}, nil
}

func (l *Log) Close() error { return l.db.Close() }

// ID names an entry by what makes it unique, so that the same thing is noted once.
func ID(kind string, parts ...string) string {
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return kind + ":" + hex.EncodeToString(sum[:16])
}

// NewID is for what can happen twice in the same way.
func NewID(kind string) string { return kind + ":" + uuid.NewString() }

// Add notes an entry and reports whether it is new. An id that is there already stays as
// it is.
func (l *Log) Add(e Entry) (bool, error) {
	if e.ID == "" || e.Kind == "" {
		return false, errors.New("an entry needs an id and a kind")
	}
	if e.At == 0 {
		e.At = clock.Now().UnixMilli()
	}
	clean := func(text string) string { return strings.TrimSpace(strings.ToValidUTF8(text, "\uFFFD")) }
	result, err := l.db.Exec(`INSERT INTO entries(id,kind,at,chat,task,title,text,detail,state,connection,service,name,message,seq)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
		e.ID, e.Kind, e.At, e.Chat, e.Task, clean(e.Title), clean(e.Text), clean(e.Detail), cmp.Or(e.State, Done), e.Connection, e.Service, e.Name, e.Message, e.Seq)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n > 0, err
}

const columns = "id,kind,at,chat,task,title,text,state,connection,service,name,message,seq"

func scan(row interface{ Scan(...any) error }, more ...any) (Entry, error) {
	var e Entry
	err := row.Scan(append([]any{&e.ID, &e.Kind, &e.At, &e.Chat, &e.Task, &e.Title, &e.Text, &e.State, &e.Connection, &e.Service, &e.Name, &e.Message, &e.Seq}, more...)...)
	return e, err
}

// Read is the Source of the log.
func (l *Log) Read(before Cursor, limit int) ([]Entry, error) {
	rows, err := l.db.Query("SELECT "+columns+" FROM entries WHERE at<? OR at=? AND id<? ORDER BY at DESC,id DESC LIMIT ?", before.At, before.At, before.ID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Entry
	for rows.Next() {
		e, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Get returns one entry with its detail.
func (l *Log) Get(id string) (Entry, error) {
	var detail string
	e, err := scan(l.db.QueryRow("SELECT "+columns+",detail FROM entries WHERE id=?", id), &detail)
	if errors.Is(err, sql.ErrNoRows) {
		return e, ErrNotFound
	}
	e.Detail = detail
	return e, err
}

// ErrNotFound is returned for an id that is not there.
var ErrNotFound = errors.New("not_found")
