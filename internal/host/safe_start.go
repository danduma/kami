package host

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"

	"kami/internal/durablefs"
)

// safeStart makes everything that the owner added wait: their plugins and the scheduled
// tasks. The recovery service asks for it when no version that worked before works any more.
// It is saved, so that the next start does not bring back what may have been the cause, and
// changes none of the settings: those say what comes back when the owner ends it.
type safeStart struct {
	path   string
	mu     sync.Mutex
	on     bool
	resume []func(context.Context) error
}

func openSafeStart(path string, asked bool) (*safeStart, error) {
	s := &safeStart{path: path}
	_, err := os.Lstat(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	s.on = err == nil || asked
	if !asked || err == nil {
		return s, nil
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(path)); err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		return nil, err
	}
	return s, durablefs.SyncDirectory(filepath.Dir(path))
}

func (s *safeStart) resting() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.on
}

// onEnd adds what to start when the owner ends it.
func (s *safeStart) onEnd(resume func(context.Context) error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.resume = append(s.resume, resume)
}

// end starts what waited. A second call starts nothing twice.
func (s *safeStart) end(ctx context.Context) error {
	s.mu.Lock()
	if !s.on {
		s.mu.Unlock()
		return nil
	}
	err := os.Remove(s.path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		s.mu.Unlock()
		return err
	}
	s.on = false
	resume := s.resume
	s.mu.Unlock()
	problems := []error{durablefs.SyncDirectory(filepath.Dir(s.path))}
	for _, start := range resume {
		problems = append(problems, start(ctx))
	}
	return errors.Join(problems...)
}
