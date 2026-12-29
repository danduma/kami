package connectors

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"time"

	"kami/harness/clock"
)

// States of a network in a post that was allowed.
const (
	targetPending = "pending"
	targetPosting = "posting"
	targetPosted  = "posted"
	targetFailed  = "failed"  // It is not there.
	targetUnclear = "unclear" // It may be there.
	targetLeft    = "left"    // The owner leaves it at that.
)

// A post is copied here when it was allowed. asked=0 marks one that no request asked for,
// so that this file itself makes it go on after a restart.
const postSchema = `
CREATE TABLE IF NOT EXISTS posts (
	id TEXT PRIMARY KEY, chat TEXT NOT NULL, asked INTEGER NOT NULL, data TEXT NOT NULL,
	created INTEGER NOT NULL, finished INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS post_targets (
	post TEXT NOT NULL, place INTEGER NOT NULL, connection TEXT NOT NULL, account TEXT NOT NULL, text TEXT NOT NULL,
	state TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '{}', url TEXT NOT NULL DEFAULT '', problem TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (post, connection));
CREATE TABLE IF NOT EXISTS profiles (connection TEXT PRIMARY KEY, data TEXT NOT NULL, read INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS links (url TEXT PRIMARY KEY, data TEXT NOT NULL, read INTEGER NOT NULL);
`

type postStore struct{ db *sql.DB }

func openPosts(path string) (*postStore, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := f.Close(); err != nil {
		return nil, err
	}
	// FULL: that a post is about to be public must be on disk before it is.
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(postSchema); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return &postStore{db}, nil
}

type savedPost struct {
	ID, Chat          string
	Asked             bool
	Held              heldPost
	Created, Finished int64
	Targets           []savedTarget
}

type savedTarget struct {
	Connection, Account, Text, State, URL, Problem string
	Steps                                          map[string]string
}

// begin saves an allowed post. One that is there already stays as it is.
func (p *postStore) begin(id, chat string, asked bool, held heldPost) error {
	data, err := json.Marshal(held)
	if err != nil {
		return err
	}
	tx, err := p.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	made, err := tx.Exec("INSERT OR IGNORE INTO posts(id,chat,asked,data,created) VALUES(?,?,?,?,?)", id, chat, asked, string(data), clock.Now().UnixMilli())
	if err != nil {
		return err
	}
	if n, _ := made.RowsAffected(); n > 0 {
		for i, t := range held.Targets {
			if !t.On {
				continue
			}
			if _, err := tx.Exec("INSERT INTO post_targets(post,place,connection,account,text,state) VALUES(?,?,?,?,?,?)", id, i, t.Connection, t.Account, held.text(t), targetPending); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func (p *postStore) post(id string) (savedPost, error) {
	list, err := p.posts("id=?", id)
	if err == nil && len(list) == 0 {
		err = ErrNotFound
	}
	if err != nil {
		return savedPost{}, err
	}
	return list[0], nil
}

func (p *postStore) posts(where string, args ...any) ([]savedPost, error) {
	rows, err := p.db.Query("SELECT id,chat,asked,data,created,finished FROM posts WHERE "+where+" ORDER BY created", args...)
	if err != nil {
		return nil, err
	}
	out := []savedPost{}
	for rows.Next() {
		var s savedPost
		var data string
		if err = rows.Scan(&s.ID, &s.Chat, &s.Asked, &data, &s.Created, &s.Finished); err == nil {
			err = json.Unmarshal([]byte(data), &s.Held)
		}
		if err != nil {
			break
		}
		out = append(out, s)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	for i := range out {
		if out[i].Targets, err = p.targets(out[i].ID); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (p *postStore) targets(post string) ([]savedTarget, error) {
	rows, err := p.db.Query("SELECT connection,account,text,state,steps,url,problem FROM post_targets WHERE post=? ORDER BY place", post)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []savedTarget{}
	for rows.Next() {
		var t savedTarget
		var steps string
		if err := rows.Scan(&t.Connection, &t.Account, &t.Text, &t.State, &steps, &t.URL, &t.Problem); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(steps), &t.Steps); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// move changes the state of a network, if it still has one of the states in from.
func (p *postStore) move(post, connection string, from []string, to, url, problem string) (bool, error) {
	list, _ := json.Marshal(from)
	r, err := p.db.Exec("UPDATE post_targets SET state=?,url=?,problem=? WHERE post=? AND connection=? AND state IN (SELECT value FROM json_each(?))", to, url, problem, post, connection, string(list))
	if err != nil {
		return false, err
	}
	n, err := r.RowsAffected()
	return n > 0, err
}

func (p *postStore) finish(id string) error {
	_, err := p.db.Exec("UPDATE posts SET finished=? WHERE id=?", clock.Now().UnixMilli(), id)
	return err
}

// postSteps are the accounts.Steps of one network.
type postSteps struct {
	store            *postStore
	post, connection string
}

func (s postSteps) Get(name string) string {
	var value sql.NullString
	_ = s.store.db.QueryRow("SELECT (SELECT value FROM json_each(steps) WHERE key=?) FROM post_targets WHERE post=? AND connection=?", name, s.post, s.connection).Scan(&value)
	return value.String
}

func (s postSteps) Set(name, value string) error {
	patch, _ := json.Marshal(map[string]string{name: value})
	_, err := s.store.db.Exec("UPDATE post_targets SET steps=json_patch(steps,?) WHERE post=? AND connection=?", string(patch), s.post, s.connection)
	return err
}

// tidyPosts looks once a day for pictures that no post needs.
func (s *Service) daily() {
	// Soon after the start, because Kami may never run for a whole day.
	for wait := time.Minute; ; wait = 24 * time.Hour {
		select {
		case <-s.ctx.Done():
			return
		case <-time.After(wait):
		}
		if err := s.warnOfEnd(); err != nil {
			s.options.Log.Error("tell about sign-ins that end", "error", err)
		}
		waiting := []heldPost{}
		if s.options.Approvals != nil {
			list, err := s.options.Approvals.Waiting()
			for _, r := range list {
				var held heldPost
				if r, e := s.options.Approvals.Held(r.ID); e == nil && r.Kind == postKind && json.Unmarshal(r.Payload, &held) == nil {
					waiting = append(waiting, held)
				}
			}
			if err != nil {
				s.options.Log.Error("list the posts that wait", "error", err)
				continue
			}
		}
		if err := s.forgetOld(waiting); err != nil {
			s.options.Log.Error("delete the pictures of old posts", "error", err)
		}
	}
}

// warnOfEnd says once, ten days before, that the owner has to make a new token.
func (s *Service) warnOfEnd() error {
	if s.options.PostNews == nil || s.options.MainChat == nil || s.options.MainChat() == "" {
		return nil
	}
	list, err := s.List()
	if err != nil {
		return err
	}
	for _, c := range list {
		if left := c.Until.Sub(clock.Now()); c.Until.IsZero() || left <= 0 || left > 10*24*time.Hour {
			continue
		}
		how := "enter a new token"
		if c.Method == App {
			how = "sign in again"
		}
		text := fmt.Sprintf("The sign-in of %s ends on %s, and %s does not let Kami renew it. Tell the user in one sentence, when it fits, that they can %s on the page Plugins.", c.Name, c.Until.Format("2 January 2006"), c.Name, how)
		if err := s.options.PostNews(s.ctx, s.options.MainChat(), fmt.Sprintf("ends/%s/%d", c.ID, c.Until.Unix()), text); err != nil {
			return err
		}
	}
	return nil
}

// forgetOld deletes the pictures of posts that finished a week ago. in are those that
// still wait.
func (s *Service) forgetOld(in []heldPost) error {
	rows, err := s.posts.posts("finished=0 OR finished>?", clock.Now().Add(-7*24*time.Hour).UnixMilli())
	if err != nil {
		return err
	}
	for _, p := range rows {
		in = append(in, p.Held)
	}
	keep := []string{}
	for _, held := range in {
		for _, p := range held.Pictures {
			keep = append(keep, p.Hash)
		}
	}
	// The pictures of link previews are read again after a week.
	if _, err := s.posts.db.Exec("DELETE FROM links WHERE read<?", clock.Now().Add(-8*24*time.Hour).UnixMilli()); err != nil {
		return err
	}
	links, err := s.linkPictures()
	if err != nil {
		return err
	}
	keep = append(keep, links...)
	folder := filepath.Dir(s.postFile("pictures", "x"))
	entries, err := os.ReadDir(folder)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	for _, entry := range entries {
		info, e := entry.Info()
		if e != nil || slices.Contains(keep, entry.Name()) || time.Since(info.ModTime()) < 24*time.Hour {
			continue
		}
		err = errors.Join(err, os.Remove(filepath.Join(folder, entry.Name())))
	}
	// Prepared ones are made again when they are needed.
	folder = filepath.Dir(s.postFile("prepared", "x"))
	entries, e := os.ReadDir(folder)
	if errors.Is(e, os.ErrNotExist) {
		return err
	}
	for _, entry := range entries {
		if info, e := entry.Info(); e == nil && time.Since(info.ModTime()) > 14*24*time.Hour {
			err = errors.Join(err, os.Remove(filepath.Join(folder, entry.Name())))
		}
	}
	return errors.Join(err, e)
}

func (s *Service) linkPictures() ([]string, error) {
	rows, err := s.posts.db.Query("SELECT data FROM links WHERE url<>'public'")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var raw string
		var page linkPage
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(raw), &page)
		out = append(out, page.Picture)
	}
	return out, rows.Err()
}
