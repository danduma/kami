package schedule

import (
	"context"
	"errors"
)

var ErrSessionHasSchedule = errors.New("session is the target of a scheduled reminder")

func (s *Service) GuardSessionArchive(id string, archive func() error) error {
	return s.ArchiveSession(context.Background(), id, false, archive)
}

// ArchiveSession serializes the archive marker and optional removal of
// armed tasks with task edits and delivery. The marker remains authoritative
// if a post-archive cleanup fails.
func (s *Service) ArchiveSession(ctx context.Context, id string, stopActivity bool, archive func() error) error {
	notes, err := s.archiveSession(ctx, id, stopActivity, archive)
	if len(notes) > 0 && s.notes.Archived != nil {
		s.notes.Archived(context.WithoutCancel(ctx), notes)
	}
	return err
}

func (s *Service) archiveSession(ctx context.Context, id string, stopActivity bool, archive func() error) (notes []string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.started || s.closed || s.poisoned {
		return nil, ErrUnavailable
	}
	var armed []Task
	for _, taskID := range s.order {
		task := s.tasks[taskID]
		if task.Status == "active" && task.deliverySession() == id {
			armed = append(armed, task)
		}
	}
	if len(armed) != 0 && !stopActivity {
		return nil, ErrSessionHasSchedule
	}
	if err := archive(); err != nil {
		return nil, err
	}
	if len(armed) == 0 {
		return nil, nil
	}
	next := make(map[string]Task, len(s.tasks)-len(armed))
	removed := make(map[string]bool, len(armed))
	for _, task := range armed {
		removed[task.Record.ID] = true
	}
	order := make([]string, 0, len(s.tasks)-len(armed))
	for _, taskID := range s.order {
		if !removed[taskID] {
			next[taskID] = s.tasks[taskID]
			order = append(order, taskID)
		}
	}
	if err := s.saveLocked(context.WithoutCancel(ctx), next, order, true); err != nil {
		logFailure(ctx, err, "Schedule: remove active tasks for archived Session %s", id)
		return nil, nil
	}
	for _, task := range armed {
		delete(s.executing, task.Record.ID)
		// A task without a chat of its own goes on in the one that its folder stands for.
		if task.Note != "" && task.Chat == "" {
			continue
		}
		s.queueNoticeLocked(task, id, "deleted")
		if task.Note != "" {
			notes = append(notes, task.Note)
		}
	}
	return notes, nil
}

func (s *Service) SetSessionTargetCheck(check HostPrepare) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.checkSessionTarget = check
}

// CheckChat reports why nothing can be delivered in a chat, such as one that is gone.
func (s *Service) CheckChat(ctx context.Context, id string) error {
	s.mu.Lock()
	check := s.checkSessionTarget
	s.mu.Unlock()
	if check == nil {
		return nil
	}
	return check(ctx, id)
}
