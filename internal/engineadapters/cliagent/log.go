package cliagent

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"kami/enginebridge"
	"kami/internal/cliagents/driver"
)

// LogEntry is something that an agent said, or a tool that it used with what came of it.
type LogEntry struct {
	Seq     int             `json:"seq"`  // its place in the log, from 0
	Kind    string          `json:"kind"` // said or tool
	Tool    string          `json:"tool,omitempty"`
	Text    string          `json:"text,omitempty"` // what it said, or what the tool was asked
	Output  string          `json:"output,omitempty"`
	Changes []driver.Change `json:"changes,omitempty"`
	// Outcome is completed, failed or cancelled, and empty for a tool that has not ended.
	Outcome string `json:"outcome,omitempty"`
}

// logPlace is where the journal has an event.
type logPlace struct {
	at   int64
	size int
}

// logItem is an entry of which the journal has the texts. A session keeps only the places,
// because a long task has many megabytes of them.
type logItem struct {
	kind       string
	begin, end logPlace
	kept       string // the entry in the transcript, of what was forgotten in part
}

// sessionLog knows the places of a journal up to an offset, so that each look at a running
// task reads only what is new. The rows also have the whole state, which makes them long.
type sessionLog struct {
	mu       sync.Mutex
	read     int64
	rewrites int
	items    []logItem
	open     map[string]int // tools that have not ended
}

var (
	rowStart = []byte(`{"kind":"`)
	rowEvent = []byte(`","event":`)
)

// LogPage is a part of a log. The places of entries are the same for as long as Rewrites is.
type LogPage struct {
	Entries  []LogEntry
	Total    int // how many entries there are
	Rewrites int
}

// Log returns up to limit entries from the given one on, or the last ones if from is negative.
func (e *Engine) Log(ctx context.Context, ref enginebridge.SessionRef, from, limit int) (LogPage, error) {
	raw, err := e.Resume(ctx, ref)
	if err != nil {
		return LogPage{}, err
	}
	s := raw.(*session)
	s.log.mu.Lock()
	defer s.log.mu.Unlock()
	for {
		rewrites := s.rewritten()
		page, err := s.log.page(filepath.Join(s.folder(), "journal.jsonl"), rewrites, from, limit)
		// Something may have been forgotten while the old file was being read.
		if s.rewritten() == rewrites {
			return page, err
		}
		if ctx.Err() != nil {
			return LogPage{}, ctx.Err()
		}
	}
}

func (s *session) rewritten() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rewrites
}

func (l *sessionLog) page(path string, rewrites, from, limit int) (LogPage, error) {
	file, err := os.Open(path)
	if err != nil {
		return LogPage{}, err
	}
	defer file.Close()
	if l.open == nil || l.rewrites != rewrites {
		l.read, l.rewrites, l.items, l.open = 0, rewrites, nil, map[string]int{}
	}
	if err = l.update(file); err != nil {
		return LogPage{}, err
	}
	page := LogPage{Entries: []LogEntry{}, Total: len(l.items), Rewrites: rewrites}
	if from < 0 {
		from = max(0, page.Total-limit)
	}
	for seq := from; seq < min(page.Total, from+limit); seq++ {
		entry, err := l.items[seq].entry(file)
		if err != nil {
			return LogPage{}, err
		}
		entry.Seq = seq
		page.Entries = append(page.Entries, entry)
	}
	return page, nil
}

// update takes in the rows since the last time. An unfinished one is left for the next time.
func (l *sessionLog) update(file *os.File) error {
	if _, err := file.Seek(l.read, io.SeekStart); err != nil {
		return err
	}
	reader := bufio.NewReaderSize(file, 1<<20)
	var row []byte
	for {
		row = row[:0]
		for {
			part, err := reader.ReadSlice('\n')
			row = append(row, part...)
			if errors.Is(err, io.EOF) {
				return nil
			}
			if err == nil {
				break
			}
			if !errors.Is(err, bufio.ErrBufferFull) {
				return err
			}
		}
		if err := l.add(row, l.read); err != nil {
			return err
		}
		l.read += int64(len(row))
	}
}

// add looks at the start of a row, which says whether it has an event for the log.
func (l *sessionLog) add(row []byte, at int64) error {
	rest, ok := bytes.CutPrefix(row, rowStart)
	if !ok {
		return nil
	}
	kind, rest, _ := bytes.Cut(rest, []byte(`"`))
	switch string(kind) {
	case "forgotten":
		// Its events are gone. What is left of them is in the transcript.
		var record record
		if err := json.Unmarshal(row, &record); err != nil {
			return err
		}
		for _, entry := range record.State.Transcript {
			if entry != "" && !strings.HasPrefix(entry, "User: ") {
				l.items = append(l.items, logItem{kept: entry})
			}
		}
		return nil
	case string(driver.Said), string(driver.ToolStarted), string(driver.ToolEnded):
	default:
		return nil
	}
	start := len(rowStart) + len(kind) + len(rowEvent)
	if !bytes.HasPrefix(row[len(rowStart)+len(kind):], rowEvent) {
		return nil
	}
	decoder := json.NewDecoder(bytes.NewReader(row[start:]))
	var event struct{ ToolID string }
	if err := decoder.Decode(&event); err != nil {
		return err
	}
	place := logPlace{at + int64(start), int(decoder.InputOffset())}
	item, known := l.open[event.ToolID]
	switch string(kind) {
	case string(driver.Said):
		l.items = append(l.items, logItem{kind: "said", begin: place})
	case string(driver.ToolStarted):
		if known {
			l.items[item].begin = place // Told once more, with what it was asked.
			return nil
		}
		l.open[event.ToolID] = len(l.items)
		l.items = append(l.items, logItem{kind: "tool", begin: place})
	case string(driver.ToolEnded):
		if known {
			l.items[item].end = place
			delete(l.open, event.ToolID)
		}
	}
	return nil
}

func (p logPlace) event(file *os.File) (event driver.Event, err error) {
	data := make([]byte, p.size)
	if _, err = file.ReadAt(data, p.at); err == nil {
		err = json.Unmarshal(data, &event)
	}
	return event, err
}

func (i logItem) entry(file *os.File) (LogEntry, error) {
	if tool, is := strings.CutPrefix(i.kept, "Tool: "); is {
		label, text, _ := strings.Cut(tool, " ")
		return LogEntry{Kind: "tool", Tool: label, Text: text, Outcome: string(driver.Completed)}, nil
	} else if i.kept != "" {
		// Who said it is gone too if its first sentence was forgotten.
		return LogEntry{Kind: "said", Text: strings.TrimPrefix(i.kept, "Assistant: ")}, nil
	}
	event, err := i.begin.event(file)
	if err != nil {
		return LogEntry{}, err
	}
	entry := LogEntry{Kind: i.kind, Tool: event.Label, Text: shown(event), Changes: event.Changes}
	if i.end.size == 0 {
		return entry, nil
	}
	if event, err = i.end.event(file); err != nil {
		return LogEntry{}, err
	}
	entry.Output, entry.Outcome = shown(event), string(event.Outcome)
	return entry, nil
}

// shown is the text of an event with all that there is of it for people.
func shown(event driver.Event) string {
	if event.Shown > 0 && event.Shown <= len(event.Whole) {
		return event.Whole[:event.Shown]
	}
	return event.Text
}
