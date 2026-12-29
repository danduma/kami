package connectors

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"kami/thirdparty/accounts"
)

// Installing a plugin that comes with Kami offers it to the owner, and connecting an
// account installs its plugin too. One that the owner had made is installed by
// accountplugins and offered at once.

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
	for _, service := range accounts.All() {
		if service.Plugin != nil && service.Plugin.Own {
			out[service.ID] = true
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
	if _, err = s.store.db.Exec("DELETE FROM plugins WHERE id=?", id); err != nil || s.options.RemovePlugin == nil {
		return err
	}
	return s.options.RemovePlugin(id)
}

// Connected lists the connections that use a plugin.
func (s *Service) Connected(plugin string) ([]Connection, error) {
	list, err := s.List()
	return slices.DeleteFunc(list, func(c Connection) bool { return c.Service != plugin }), err
}

// Replugged tells the sessions and the connections that a plugin changed.
func (s *Service) Replugged(plugin string) error {
	list, err := s.store.connections()
	if err != nil {
		return err
	}
	for _, c := range list {
		if c.Service == plugin {
			// It may say more now about what did not change.
			if err := s.store.exec("UPDATE syncs SET whole=0 WHERE connection=?", c.ID); err != nil {
				return err
			}
			s.poke(c.ID)
		}
	}
	s.options.Changed()
	return nil
}

// Sample reads the beginning of a source with a connected account. It changes nothing.
func (s *Service) Sample(ctx context.Context, id, source string, most int) ([]accounts.Item, error) {
	c, err := s.store.connection(id)
	if err != nil {
		return nil, err
	}
	client, err := s.client(c)
	if err != nil {
		return nil, err
	}
	defer client.Close()
	i := slices.IndexFunc(client.Service.Sources, func(o accounts.Source) bool { return o.ID == source })
	if i < 0 {
		return nil, fmt.Errorf("%w: there is no source %q", ErrInvalid, source)
	}
	items, enough := []accounts.Item{}, errors.New("enough")
	err = client.Service.Sources[i].List(ctx, client, func(item accounts.Item) error {
		if items = append(items, item); len(items) >= most {
			return enough
		}
		return nil
	})
	if errors.Is(err, enough) {
		err = nil
	}
	return items, err
}
