package tasks

import (
	"context"
	"fmt"
	"strings"

	"kami/enginebridge"
	"kami/internal/cliagents/driver"
	"kami/internal/engineadapters/cliagent"
)

// LogEntry is one thing that an agent said or did, with the output of its tools.
type LogEntry struct {
	cliagent.LogEntry
	Cut bool `json:"cut,omitempty"` // some of its texts are shortened
}

// Log is a part of all that an agent said and did.
type Log struct {
	// Edition changes when entries get other places, because something was forgotten.
	Edition int        `json:"edition"`
	Total   int        `json:"total"`
	Entries []LogEntry `json:"entries"`
}

const (
	logPage = 40
	// In a list each text has only its start, because phones read it again and again.
	listedText = 4 << 10
	wholeText  = 256 << 10
)

// Log returns entries from the given one on, or the last ones if from is negative.
func (s *Service) Log(ctx context.Context, caller, id string, from, limit int) (Log, error) {
	if limit <= 0 || limit > logPage {
		limit = logPage
	}
	return s.log(ctx, caller, id, from, limit, listedText)
}

// LogEntry returns one entry with all its texts.
func (s *Service) LogEntry(ctx context.Context, caller, id string, seq int) (LogEntry, error) {
	log, err := s.log(ctx, caller, id, max(0, seq), 1, wholeText)
	if err != nil {
		return LogEntry{}, err
	}
	if seq < 0 || len(log.Entries) == 0 {
		return LogEntry{}, enginebridge.NewError("invalid_input", fmt.Sprintf("the log has no entry %d", seq))
	}
	return log.Entries[0], nil
}

func (s *Service) log(ctx context.Context, caller, id string, from, limit, most int) (Log, error) {
	engine, err := s.running()
	if err != nil {
		return Log{}, err
	}
	task, err := s.find(ctx, caller, id)
	if err != nil {
		return Log{}, err
	}
	page, err := engine.Log(ctx, task.ref(), from, limit)
	if enginebridge.Code(err) == driver.SessionMissing {
		return Log{Entries: []LogEntry{}}, nil // It is being started.
	}
	if err != nil {
		return Log{}, err
	}
	log := Log{Edition: page.Rewrites, Total: page.Total, Entries: make([]LogEntry, len(page.Entries))}
	for i, entry := range page.Entries {
		log.Entries[i] = cutEntry(entry, most)
	}
	return log, nil
}

func cutEntry(entry cliagent.LogEntry, most int) LogEntry {
	out := LogEntry{LogEntry: entry}
	cut := func(text string) string {
		short := shortened(text, most)
		out.Cut = out.Cut || short != text
		return short
	}
	out.Text = cut(entry.Text)
	if entry.Outcome == string(driver.Failed) && len(entry.Output) > most {
		// What went wrong is at the end.
		out.Output, out.Cut = "…"+strings.ToValidUTF8(entry.Output[len(entry.Output)-most:], ""), true
	} else {
		out.Output = cut(entry.Output)
	}
	out.Changes = nil
	for _, change := range entry.Changes {
		out.Changes = append(out.Changes, driver.Change{Path: change.Path, Diff: cut(change.Diff)})
	}
	return out
}
