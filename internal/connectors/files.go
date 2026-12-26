package connectors

import (
	"context"
	"slices"
	"strings"
	"time"

	"kami/thirdparty/accounts"
)

// filesSource is the source of every service that keeps files.
const filesSource = "files"

// File is one file in a connected account, as the searchable copy knows it.
type File struct {
	ID         int64
	Connection string
	Name       string
	Author     string
	URL        string
	ChangedAt  time.Time
}

// FilePlace is an account whose files are kept searchable.
type FilePlace struct {
	Connection string
	Service    string
	Name       string // What the owner calls the place, such as OneDrive.
	Account    string
	Syncing    bool
	Error      string
}

// FilePlaces lists the connected accounts that show files here.
func (s *Service) FilePlaces() ([]FilePlace, error) {
	list, err := s.List()
	if err != nil {
		return nil, err
	}
	places := []FilePlace{}
	for _, c := range list {
		if !slices.Contains(c.Index, filesSource) {
			continue
		}
		service, ok := accounts.Find(c.Service)
		if !ok {
			continue
		}
		place := FilePlace{Connection: c.ID, Service: c.Service, Name: service.Name, Account: c.Account, Syncing: c.Syncing, Error: c.Error}
		switch c.Service {
		case "google":
			place.Name = "Google Drive"
		case "microsoft":
			place.Name = "OneDrive"
		}
		for _, row := range c.Indexed {
			if row.Source == filesSource && place.Error == "" {
				place.Error = row.Error
			}
		}
		if place.Error == "" && c.Status == NeedsSignIn {
			place.Error = "Sign in again."
		}
		places = append(places, place)
	}
	return places, nil
}

// Files gives the newest files of these connections.
func (s *Service) Files(ctx context.Context, connections []string, limit int) ([]File, error) {
	if len(connections) == 0 {
		return nil, nil
	}
	args := []any{filesSource}
	for _, id := range connections {
		args = append(args, id)
	}
	marks := strings.TrimSuffix(strings.Repeat("?,", len(connections)), ",")
	rows, err := s.store.db.QueryContext(ctx, "SELECT id,connection,title,author,url,at FROM docs WHERE source=? AND connection IN ("+marks+") ORDER BY at DESC,id LIMIT ?", append(args, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []File
	for rows.Next() {
		var f File
		var at int64
		if err := rows.Scan(&f.ID, &f.Connection, &f.Name, &f.Author, &f.URL, &at); err != nil {
			return nil, err
		}
		if at != 0 {
			f.ChangedAt = time.Unix(at, 0).UTC()
		}
		out = append(out, f)
	}
	return out, rows.Err()
}
