// Package records has what every database of records on the Host shares: the ones that
// belong to an App (internal/apps) and the shared ones (internal/shared).
package records

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"strings"
	"time"

	"kami/harness/clock"

	_ "modernc.org/sqlite"
)

const MaxQueryRows = 1000
const QueryTimeout = 5 * time.Second

var ErrNotOneQuery = errors.New("only one statement that reads is allowed")

type QueryResult struct {
	Columns   []string `json:"columns"`
	Rows      [][]any  `json:"rows"`
	Truncated bool     `json:"truncated"`
}

// Query runs a single read-only statement against the SQLite file at path, which has to
// exist. The result never exceeds 1,000 rows.
func Query(ctx context.Context, path, query string, args ...any) (QueryResult, error) {
	result := QueryResult{Rows: [][]any{}}
	if !OneQuery(query) {
		return result, ErrNotOneQuery
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	timer := clock.NewTimer(QueryTimeout)
	defer timer.Stop()
	go func() {
		select {
		case <-timer.C:
			cancel()
		case <-ctx.Done():
		}
	}()
	// SQLite's own read-only file mode. The grammar check above only limits the statement
	// count and excludes ATTACH; it does not attempt to recognize every SQL write.
	u := url.URL{Scheme: "file", Path: path}
	q := u.Query()
	q.Set("mode", "ro")
	q.Add("_pragma", "query_only(1)")
	q.Add("_pragma", "busy_timeout(5000)")
	u.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return result, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	result.Columns, err = rows.Columns()
	if err != nil {
		return result, err
	}
	for rows.Next() {
		if len(result.Rows) == MaxQueryRows {
			result.Truncated = true
			break
		}
		values := make([]any, len(result.Columns))
		dest := make([]any, len(values))
		for i := range values {
			dest[i] = &values[i]
		}
		if err := rows.Scan(dest...); err != nil {
			return result, err
		}
		for i, v := range values {
			if raw, ok := v.([]byte); ok {
				values[i] = string(raw)
			}
		}
		result.Rows = append(result.Rows, values)
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	return result, ctx.Err()
}

// OneQuery reports whether this is one statement that reads. SQLite accepts semicolons inside quoted names, strings and comments. Scan
// those constructs so normal queries work without admitting a second statement.
func OneQuery(query string) bool {
	first := ""
	ended := false
	for i := 0; i < len(query); {
		c := query[i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' {
			i++
			continue
		}
		if c == '-' && i+1 < len(query) && query[i+1] == '-' {
			i += 2
			for i < len(query) && query[i] != '\n' {
				i++
			}
			continue
		}
		if c == '/' && i+1 < len(query) && query[i+1] == '*' {
			end := strings.Index(query[i+2:], "*/")
			if end < 0 {
				return false
			}
			i += end + 4
			continue
		}
		if ended {
			return false
		}
		if first == "" {
			start := i
			for i < len(query) && ((query[i] >= 'a' && query[i] <= 'z') || (query[i] >= 'A' && query[i] <= 'Z')) {
				i++
			}
			first = strings.ToUpper(query[start:i])
			if first != "SELECT" && first != "WITH" && first != "EXPLAIN" && first != "VALUES" {
				return false
			}
			continue
		}
		if c == ';' {
			ended = true
			i++
			continue
		}
		if c == '\'' || c == '"' || c == '`' || c == '[' {
			end := c
			if c == '[' {
				end = ']'
			}
			i++
			closed := false
			for i < len(query) {
				if query[i] == end {
					i++
					if end != ']' && i < len(query) && query[i] == end {
						i++
						continue
					}
					closed = true
					break
				}
				i++
			}
			if !closed {
				return false
			}
			continue
		}
		i++
	}
	return first != ""
}
