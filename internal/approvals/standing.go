package approvals

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"kami/harness/clock"
	"kami/internal/cards"
)

// ByStanding: the owner had allowed this for every run of the scheduled task, or everywhere.
const ByStanding = "standing"

// Lasting is what the owner can allow for good instead of once: for every run of a scheduled
// task, or in all of their work.
type Lasting struct {
	// What tells changes apart: the connection and account, and what is done there. For a
	// message that includes who gets it.
	What string `json:"-"`
	// Name says it to the owner: the action, or the people who get the messages.
	Name string `json:"name"`
	// Message: Name is who gets messages.
	Message bool `json:"message,omitempty"`
	// Everywhere: it holds for all that the owner has Kami do, with or without a scheduled
	// task. Name is then a word that clients know, and not a sentence.
	Everywhere bool `json:"everywhere,omitempty"`
}

// tasks are the scheduled tasks that a permission is saved for. One that holds everywhere is
// saved for none.
func (l Lasting) tasks(r Request) []string {
	if l.Everywhere {
		return []string{""}
	}
	return r.TaskIDs
}

// Same makes Lasting.What from all that has to be the same the next time.
func Same(parts ...any) string {
	data, _ := json.Marshal(parts)
	return string(data)
}

// Standing is what the owner allowed for every run of one scheduled task, or everywhere.
type Standing struct {
	ID         string
	Task       string // the id of the scheduled task; empty if it holds everywhere
	Connection string
	Lasting
	Granted int64
}

// RegisterLasting names what tells whether a request of a kind can be allowed for good. r comes
// with its Payload. It must report false for whatever pays or
// deletes, and where nobody can tell. Do this before Start.
func (s *Service) RegisterLasting(kind string, lasting func(r Request) (Lasting, bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lasting[kind] = lasting
}

// Lasting tells what the owner can allow always instead of once, for a request with its
// Payload. What does not hold everywhere has that choice only in work for scheduled tasks that
// are still there. There is none for what somebody else asked for, and what holds everywhere is
// still asked for by a task that wants the owner asked each time.
func (s *Service) Lasting(r Request) (Lasting, bool) {
	s.mu.Lock()
	lasting, once := s.lasting[r.Kind], s.button[r.Kind]
	s.mu.Unlock()
	if lasting == nil || once || r.Shared != nil {
		return Lasting{}, false
	}
	found, ok := lasting(r)
	switch {
	case !ok || found.What == "":
		return Lasting{}, false
	case found.Everywhere:
		return found, !r.AskFirst
	}
	return found, len(r.TaskIDs) > 0 && !slices.Contains(r.TaskIDs, "")
}

// Allows tells whether the owner has allowed a change for good, so that whoever wants it can
// make it at once. It saves nothing.
func (s *Service) Allows(in Draft) (bool, error) { return s.standing(Request{Draft: in}) }

// standing tells whether a new request needs no answer, because the owner allowed it everywhere
// or for every scheduled task behind it.
func (s *Service) standing(r Request) (bool, error) {
	lasting, ok := s.Lasting(r)
	if !ok {
		return false, nil
	}
	for _, task := range lasting.tasks(r) {
		var n int
		if err := s.db.QueryRow("SELECT count(*) FROM standing WHERE task=? AND what=?", task, lasting.What).Scan(&n); err != nil || n == 0 {
			return false, err
		}
	}
	return true, nil
}

// AnswerAlways allows a request, with the text that the owner sent if there is one, and also
// what is the same in every later run of its scheduled tasks, or everywhere. Both are saved in one step. Its
// errors are those of Answer and Edit, and ErrInvalid where the owner has to be asked each time.
func (s *Service) AnswerAlways(id, hash string, text *cards.DraftText) (Request, error) {
	r, err := s.Held(id)
	if err != nil {
		return r, err
	}
	sent := hash
	if text != nil {
		sent = editedHash(hash, *text)
	}
	if r.State != Waiting || r.Hash != hash {
		return s.repeated(id, sent, true)
	}
	if text != nil {
		if r, r.Card, err = s.edited(id, hash, *text); err != nil {
			return r, err
		}
		r.Card = r.Card.clean()
	}
	lasting, ok := s.Lasting(r)
	if !ok {
		return r, fmt.Errorf("%w: this has to be asked each time", ErrInvalid)
	}
	now := clock.Now().UnixMilli()
	tx, err := s.db.Begin()
	if err != nil {
		return r, err
	}
	defer tx.Rollback()
	result, err := tx.Exec("UPDATE requests SET title=?,reason=?,detail=?,payload=?,hash=?,state=?,answered_by=?,answered=? WHERE id=? AND state=? AND hash=?",
		r.Title, r.Reason, r.Detail, r.Payload, sent, Allowed, ByButton, now, id, Waiting, hash)
	if err != nil {
		return r, err
	}
	if n, err := result.RowsAffected(); err != nil {
		return r, err
	} else if n == 0 {
		_ = tx.Rollback() // Reading it again needs the connection.
		return s.repeated(id, sent, true)
	}
	for _, task := range lasting.tasks(r) {
		if _, err := tx.Exec("INSERT INTO standing(id,task,connection,what,name,message,granted) VALUES(?,?,?,?,?,?,?) ON CONFLICT(task,what) DO NOTHING",
			uuid.NewString(), task, r.Connection, lasting.What, lasting.Name, lasting.Message, now); err != nil {
			return r, err
		}
	}
	if err := tx.Commit(); err != nil {
		return r, err
	}
	return s.answered(id, true)
}

// Standing lists what the owner allowed for good, the oldest first.
func (s *Service) Standing() ([]Standing, error) {
	rows, err := s.db.Query("SELECT id,task,connection,what,name,message,granted FROM standing ORDER BY granted,rowid")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Standing
	for rows.Next() {
		var g Standing
		if err := rows.Scan(&g.ID, &g.Task, &g.Connection, &g.What, &g.Name, &g.Message, &g.Granted); err != nil {
			return nil, err
		}
		g.Everywhere = g.Task == ""
		out = append(out, g)
	}
	return out, rows.Err()
}

// EndStanding makes Kami, or a scheduled task, ask again. What has begun goes on.
func (s *Service) EndStanding(id string) error {
	result, err := s.db.Exec("DELETE FROM standing WHERE id=?", id)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return cmp.Or(err, ErrNotFound)
	}
	return nil
}

// endConnection ends what was allowed for a connection that was removed, limited to reading or
// signed in to another account.
func (s *Service) endConnection(id string) error {
	_, err := s.db.Exec("DELETE FROM standing WHERE connection=?", id)
	return err
}
