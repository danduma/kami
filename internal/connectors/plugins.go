package connectors

import (
	"context"

	"kami/thirdparty/accounts"
)

// The plugins for accounts come with Kami. Installing one offers it to the owner;
// connecting an account installs its plugin too.

func (s *Service) installed() (map[string]bool, error) {
	list, err := s.store.connections()
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for _, c := range list {
		if service, _ := accounts.Find(c.Service); service.Plugin != nil {
			out[c.Service] = true
		}
	}
	rows, err := s.store.db.Query("SELECT id FROM plugins")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

func (s *Service) Install(id string) error {
	if service, found := accounts.Find(id); !found || service.Plugin == nil {
		return ErrNotFound
	}
	_, err := s.store.db.Exec("INSERT OR IGNORE INTO plugins(id) VALUES(?)", id)
	return err
}

// Uninstall removes a plugin and every account that was connected with it.
func (s *Service) Uninstall(ctx context.Context, id string) error {
	if service, found := accounts.Find(id); !found || service.Plugin == nil {
		return ErrNotFound
	}
	list, err := s.store.connections()
	if err != nil {
		return err
	}
	for _, c := range list {
		if c.Service == id {
			if err := s.Remove(ctx, c.ID); err != nil {
				return err
			}
		}
	}
	_, err = s.store.db.Exec("DELETE FROM plugins WHERE id=?", id)
	return err
}
