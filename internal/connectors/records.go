package connectors

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"kami/harness/clock"
	"kami/thirdparty/accounts"
)

// What a service says an item is, as a record of the business, is kept beside the text to search.
// The company copies it from here (internal/company/mirror.go), so choosing a program as the home
// of an area needs no new listing. A record that is gone stays marked, for whoever copied it.

const recordSchema = `
CREATE TABLE IF NOT EXISTS records (
	connection TEXT NOT NULL, source TEXT NOT NULL, item TEXT NOT NULL, collection TEXT NOT NULL,
	title TEXT NOT NULL, url TEXT NOT NULL, value TEXT NOT NULL, changed INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (connection, source, item));
CREATE UNIQUE INDEX IF NOT EXISTS records_changed ON records(changed);
CREATE INDEX IF NOT EXISTS records_read ON records(connection, collection, changed);
`

const (
	// manyRecords bounds a source with records. A business has more invoices than anybody searches.
	manyRecords = 100_000
	// wholeEvery is how often a source that can give only what changed is listed from the beginning,
	// to find what is gone.
	wholeEvery = 24 * time.Hour
	// changedOverlap covers a clock there that is a little off.
	changedOverlap = 10 * time.Minute
)

// Kept is one record of a connected account.
type Kept struct {
	Item, Collection, Title, URL string
	Value                        json.RawMessage
	Changed                      int64 // A time in nanoseconds that no other record has.
	Gone                         bool
}

// UseRecords hears of accounts with new records. Call it before Start.
func (s *Service) UseRecords(changed func(Connection)) { s.recorded = changed }

// Records lists those that changed after a mark, the oldest change first.
func (s *Service) Records(ctx context.Context, connection, collection string, after int64, most int) ([]Kept, error) {
	rows, err := s.store.db.QueryContext(ctx, "SELECT item,collection,title,url,value,changed,gone FROM records WHERE connection=? AND collection=? AND changed>? ORDER BY changed LIMIT ?", connection, collection, after, most)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var found []Kept
	for rows.Next() {
		var k Kept
		var value string
		if err := rows.Scan(&k.Item, &k.Collection, &k.Title, &k.URL, &value, &k.Changed, &k.Gone); err != nil {
			return nil, err
		}
		k.Value = json.RawMessage(value)
		found = append(found, k)
	}
	return found, rows.Err()
}

// Recording lists the accounts whose service gives records, with their collections.
func (s *Service) Recording() (map[string][]string, error) {
	list, err := s.store.connections()
	if err != nil {
		return nil, err
	}
	found := map[string][]string{}
	for _, c := range list {
		service, _ := accounts.Find(c.Service)
		for _, source := range service.Sources {
			for _, collection := range source.Records {
				if !slices.Contains(found[c.ID], collection) {
					found[c.ID] = append(found[c.ID], collection)
				}
			}
		}
	}
	return found, nil
}

// Banks is the category of the services that are there for bank lines.
const Banks = "Banks"

func (s *Service) IsBank(c Connection) bool {
	service, _ := accounts.Find(c.Service)
	return service.Category == Banks
}

// KeepRecords reads the sources of an account too that these collections come from. The owner
// chose the account for them.
func (s *Service) KeepRecords(ctx context.Context, id string, collections []string) error {
	c, err := s.store.connection(id)
	if err != nil {
		return err
	}
	service, _ := accounts.Find(c.Service)
	index := slices.Clone(c.Index)
	for _, source := range service.Sources {
		if !slices.Contains(index, source.ID) && slices.ContainsFunc(source.Records, func(name string) bool { return slices.Contains(collections, name) }) {
			index = append(index, source.ID)
		}
	}
	if len(index) == len(c.Index) {
		return nil
	}
	_, err = s.Update(ctx, id, Input{Index: &index})
	return err
}

// again reads an account once more after something was changed there, so that the copy shows it.
func (s *Service) again(c Connection) {
	service, _ := accounts.Find(c.Service)
	if slices.ContainsFunc(service.Sources, func(source accounts.Source) bool { return len(source.Records) > 0 }) {
		s.poke(c.ID)
	}
}

// versioned adds the record to the version of an item, so that a plugin that learns to say more
// is asked again, and an item is new when only its record is.
func versioned(item accounts.Item) accounts.Item {
	if item.Record != nil && item.Version != "" {
		raw, _ := json.Marshal([]any{item.Record, item.URL})
		digest := sha256.Sum256(raw)
		item.Version += " " + hex.EncodeToString(digest[:8])
	}
	return item
}

// nextMark is a time that no record has yet, at least the one that is bound to it.
const nextMark = "max(?,(SELECT COALESCE(max(changed),0)+1 FROM records))"

func (s *store) keepRecord(connection, source string, item accounts.Item) error {
	if item.Record == nil {
		return nil
	}
	value, err := json.Marshal(item.Record.Value)
	if err != nil {
		return err
	}
	return s.exec(`INSERT INTO records(connection,source,item,collection,title,url,value,changed) VALUES(?,?,?,?,?,?,?,`+nextMark+`)
		ON CONFLICT(connection,source,item) DO UPDATE SET collection=excluded.collection,title=excluded.title,url=excluded.url,value=excluded.value,changed=excluded.changed,gone=0
		WHERE gone=1 OR collection<>excluded.collection OR title<>excluded.title OR url<>excluded.url OR value<>excluded.value`,
		connection, source, item.ID, item.Record.Collection, clip(clean(item.Title), 500), item.URL, string(value), clock.Now().UnixNano())
}

// loseRecords marks what an account no longer has. where chooses among its records.
func loseRecords(db interface {
	Query(query string, args ...any) (*sql.Rows, error)
	Exec(query string, args ...any) (sql.Result, error)
}, where string, args ...any) error {
	rows, err := db.Query("SELECT source,item,connection FROM records WHERE gone=0 AND "+where, args...)
	if err != nil {
		return err
	}
	var lost [][3]string
	for rows.Next() {
		var one [3]string
		if err := rows.Scan(&one[0], &one[1], &one[2]); err != nil {
			rows.Close()
			return err
		}
		lost = append(lost, one)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, one := range lost {
		if _, err := db.Exec("UPDATE records SET gone=1,changed="+nextMark+" WHERE connection=? AND source=? AND item=?", clock.Now().UnixNano(), one[2], one[0], one[1]); err != nil {
			return err
		}
	}
	return nil
}

func (s *store) lastRecord(connection string) int64 {
	var last int64
	_ = s.db.QueryRow("SELECT COALESCE(max(changed),0) FROM records WHERE connection=?", connection).Scan(&last)
	return last
}

// since says from when on a source has to be listed, or zero for all of it.
func (s *store) since(connection string, source accounts.Source, now time.Time) time.Time {
	if !source.Since {
		return time.Time{}
	}
	var run, whole int64
	if s.db.QueryRow("SELECT run,whole FROM syncs WHERE connection=? AND source=?", connection, source.ID).Scan(&run, &whole) != nil || run == 0 || whole == 0 || now.Sub(time.Unix(0, whole)) >= wholeEvery {
		return time.Time{}
	}
	return time.Unix(0, run).Add(-changedOverlap).UTC()
}

// rest marks everything as still there after a listing of the changes only.
func (s *store) rest(connection, source string, run int64) error {
	return s.exec("UPDATE docs SET seen=? WHERE connection=? AND source=?", run, connection, source)
}

func (s *store) wholeAt(connection, source string, started time.Time) error {
	return s.exec("UPDATE syncs SET whole=? WHERE connection=? AND source=?", started.UnixNano(), connection, source)
}
