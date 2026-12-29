package cliagent

import (
	"bytes"
	"encoding/json"
	"errors"
	"log/slog"
	"path/filepath"
	"time"

	"kami/harness/clock"
	"kami/internal/localstate"
)

// Kami's record of a task is short: what was asked, what was answered and the events of its
// tools. The CLI keeps a longer copy of its own, and the journal repeats the whole state in
// every row. Both are cut back here.

// compactAfter is how much a journal may grow before its rows lose the repeated states.
const compactAfter = 4 << 20

// retireAfter is how long a task stays quiet before its CLI deletes its conversation. The
// next message begins a new one with Kami's record.
const retireAfter = 7 * 24 * time.Hour

const afterRetiring = "This task was quiet for a while, so it goes on in a new conversation, which begins with Kami's record of the old one."

// compact writes the journal again. Each event keeps its row, for the log and for what may
// be forgotten, and only the last row has the whole state, which load takes.
func (s *session) compact() error {
	var out bytes.Buffer
	var problem error
	err := s.rows(func(row record) bool {
		switch {
		case row.Kind == "forgotten":
			row.State = projection{Transcript: row.State.Transcript} // what the log shows of before
		case row.Event != nil:
			row.State = projection{}
		default:
			return true
		}
		line, err := json.Marshal(row)
		if err != nil {
			problem = err
			return false
		}
		out.Write(append(line, '\n'))
		return true
	})
	if err != nil || problem != nil {
		return errors.Join(err, problem)
	}
	line, err := json.Marshal(record{Kind: "compacted", State: s.data})
	if err != nil {
		return err
	}
	out.Write(append(line, '\n'))
	if err = localstate.WritePrivate(filepath.Join(s.folder(), "journal.jsonl"), out.Bytes()); err != nil {
		return err
	}
	s.rewrites++
	s.journalSize, s.compactedSize = int64(out.Len()), int64(out.Len())
	return nil
}

// grown compacts the journal when it has grown enough since the last time.
func (s *session) grown() {
	if s.journalSize-s.compactedSize <= s.engine.compactAfter {
		return
	}
	if err := s.compact(); err != nil {
		s.compactedSize = s.journalSize // The journal is still whole. It is tried again later.
		slog.Warn("compact the journal of a task", "task", s.ref.Handle, "error", err)
	}
}

// retire gives up the CLI's conversation of a task that has been quiet for retireAfter.
// Kami keeps its record, and the next message begins a new conversation with it.
func (s *session) retire() {
	if len(s.data.Copies) == 0 || s.deleted || s.data.Forgetting || s.turnLive || s.ticket != nil ||
		s.data.Background > 0 || len(s.data.Helpers) > 0 || len(s.data.Questions) > 0 || len(s.data.Runs) == 0 {
		return
	}
	var last time.Time
	for _, r := range s.data.Runs {
		if !r.State.Terminal() {
			return
		}
		last = latest(last, r.At, r.Ended)
	}
	if clock.Now().Sub(last) < retireAfter {
		return
	}
	s.closeConnection()
	if s.life.Err() != nil {
		return
	}
	s.data.Dispose = append(s.data.Dispose, s.data.Copies...)
	s.data.Copies = nil
	s.data.SessionID = ""
	s.data.ContextPending = false // A new conversation begins with the current instructions.
	s.data.Handover = len(s.data.Transcript) > 0
	s.data.Retired = s.data.Handover
	if err := s.save("conversation.retired", true); err != nil {
		return
	}
	s.disposeLater()
}

func latest(times ...time.Time) time.Time {
	var out time.Time
	for _, t := range times {
		if t.After(out) {
			out = t
		}
	}
	return out
}
