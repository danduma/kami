package connectors

import (
	"context"
	"errors"
	"net/url"
	"time"

	"kami/internal/authorization"
	"kami/thirdparty/accounts"
)

// endVisit tells the service that its access is over. The owner's wish does not wait for it.
func (s *Service) endVisit(ctx context.Context, id string) {
	c, err := s.store.connection(id)
	if err != nil || c.Method != App {
		return
	}
	service, _ := accounts.Find(c.Service)
	if service.OAuth == nil || service.OAuth.Visit == nil {
		return
	}
	g, err := s.grant(id)
	values, e := s.values(c, service)
	if err = errors.Join(err, e); err == nil {
		ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		err = service.EndVisit(ctx, s.options.Transport, values, g)
	}
	if err != nil {
		s.options.Log.Warn("take an access back at the service", "connection", id, "error", s.options.Credentials.Redact(err.Error()))
	}
}

// visit signs in on a page that the service makes for this time.
func (s *Service) visit(ctx context.Context, session *authorization.Session, service accounts.Service, id string, values map[string]string, state string, open func(string) (url.Values, error)) (accounts.Grant, map[string]string, error) {
	old, err := s.grant(id)
	if err != nil {
		return old, nil, err
	}
	page, err := service.Visit(ctx, s.options.Transport, values, state, old)
	var refused *accounts.Error
	if errors.As(err, &refused) && old.Access != "" && refused.Status >= 400 && refused.Status < 500 {
		// The access that should be repaired is gone, so this is a new one.
		page, err = service.Visit(ctx, s.options.Transport, values, state, accounts.Grant{})
	}
	if err != nil {
		return old, nil, err
	}
	if page.Returns {
		after, err := open(page.Page)
		if err != nil {
			return old, nil, err
		}
		return page.Finish(ctx, after.Get("code"))
	}
	session.Notify(ctx, authorization.Notice{Message: "Sign in on the page that opens. Kami notices when you are done.", URL: page.Page})
	if err := page.Wait(ctx, s.between); err != nil {
		return old, nil, err
	}
	return page.Finish(ctx, "")
}

// between waits between two questions whether the owner is done.
func (s *Service) between(ctx context.Context) error {
	wait := 3 * time.Second
	if s.options.Pause > 0 {
		wait = s.options.Pause
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(wait): // The owner is at the service now, so this is no simulated time.
		return nil
	}
}
