// Package approvals holds changes that cannot be undone until the owner allows
// them, and then makes each one itself, once.
//
// For the parts of Kami that use it:
//
//   - Open, then Register one Action per kind of change, then Start. Close on exit.
//   - Whoever wants a change calls Create and gives the agent WaitText at once.
//     The outcome arrives through Options.Report, also after a restart.
//   - A kind whose requests the owner can edit before allowing them also calls
//     RegisterEdit.
//   - The owner answers through Handler, or AnswerTyped when that is switched on.
//     Only the owner's own client may reach these two and SetTypedYes. Never offer
//     them to agents, plugins, channels or app pages.
//   - A kind that the owner can allow for good, for every run of a scheduled task or
//     everywhere, also calls RegisterLasting. Create then carries out what was allowed
//     that way at once, and Allows tells it beforehand.
//   - A kind that only the owner's own button can allow, each time anew, uses
//     RegisterButtonOnly instead of Register.
//   - Where a rule of the owner lets somebody else decide, AnswerByPerson records it.
//     Only the code that has checked who pressed the button may call it.
//   - Stopping a task, deleting a chat and switching a connection back to "Only
//     read" call Withdraw.
package approvals

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"kami/harness/clock"
	"kami/internal/cards"
)

// WaitText is what an agent gets back when its change has to wait.
const WaitText = "Waiting for the owner; the outcome will arrive as a message"

// States of a request.
const (
	Waiting = "waiting" // for the owner
	Allowed = "allowed" // being carried out, or about to be
	Refused = "refused" // by the owner, or withdrawn; see AnsweredBy
	Done    = "done"
	Failed  = "failed"  // nothing was changed
	Unclear = "unclear" // it may or may not have been made; it is not tried again
)

// What answered a request.
const (
	ByButton     = "button"
	ByPerson     = "person" // the one in Shared, by a button in a chat service
	ByTyping     = "typed"
	ByWithdrawal = "withdrawn"
)

var (
	ErrInvalid  = errors.New("invalid_request")
	ErrNotFound = errors.New("not_found")
	// ErrAnswered: another answer came first, or the request was withdrawn.
	ErrAnswered = errors.New("already_answered")
	// ErrChanged: the answer is for an older version of the card.
	ErrChanged = errors.New("request_changed")
	// ErrNotMade is wrapped by an Action that knows it changed nothing.
	ErrNotMade = errors.New("nothing was changed")
)

// Origin says where a request comes from. Its outcome goes to Chat.
type Origin struct {
	Chat       string `json:"chat"`
	Task       string `json:"task,omitempty"`
	Job        string `json:"job,omitempty"`
	Note       string `json:"duty,omitempty"`
	Connection string `json:"connection,omitempty"`
	// AskFirst: a scheduled task behind this work wants the owner asked before every change. The
	// Host keeps that for the work that goes on after the outcome.
	AskFirst bool `json:"-"`
	// Notes are all scheduled tasks behind this work, with their notes' paths. Note is the one
	// that the owner is told of.
	Notes []string `json:"-"`
	// TaskIDs are the ids of the same tasks in the same order. An id is empty if its task was
	// gone. Unlike a path, it is never that of a later task.
	TaskIDs []string `json:"-"`
	// Shared is set when the change was asked for in a chat with other people.
	Shared *Shared `json:"shared,omitempty"`
}

// Shared says who asked for a change, and in which chat. The outcome goes there.
type Shared struct {
	Channel string `json:"channel"`
	Place   string `json:"place"` // the name of the chat
	Thread  string `json:"thread,omitempty"`
	// Sender is the person's account on the chat service, and Person their name.
	Sender string `json:"sender"`
	Person string `json:"person"`
	Owner  bool   `json:"owner,omitempty"`
	// OwnerDecides says that the person may not allow it themselves.
	OwnerDecides bool `json:"ownerDecides,omitempty"`
	// Area is the part of the business whose rules decide about it, if that is not the account
	// in which it is done: an invoice goes out by the owner's mail.
	Area string `json:"area,omitempty"`
}

// WaitText says for whom a change of this origin waits.
func (o Origin) WaitText() string {
	if o.Shared == nil || o.Shared.OwnerDecides {
		return WaitText
	}
	return "Waiting for " + o.Shared.Person + ", who was sent a button to allow it; the outcome will arrive as a message"
}

// For names the person of a shared chat in the title of a request.
func (o Origin) For() string {
	if o.Shared == nil || o.Shared.Owner {
		return ""
	}
	return " for " + o.Shared.Person
}

// Card is one version of what the owner is asked.
type Card struct {
	Title  string `json:"title"`
	Reason string `json:"reason,omitempty"` // The agent's own words: a claim, not a fact.
	Detail string `json:"detail,omitempty"` // The exact request, written by the Host.
	// Payload is what the Action needs to do exactly what Detail shows. Clients never
	// get it. Get and Waiting leave it out, and it is deleted when it has been used.
	Payload []byte `json:"-"`
}

// Draft is a request that has not been saved.
type Draft struct {
	Kind string `json:"kind"` // Names the Action.
	Origin
	Card
}

// Request is a saved request. Times are Unix milliseconds.
type Request struct {
	ID string `json:"id"`
	Draft
	Hash       string `json:"hash"` // Of this version; an answer has to name it.
	State      string `json:"state"`
	AnsweredBy string `json:"answeredBy,omitempty"`
	Outcome    string `json:"outcome,omitempty"`
	CreatedAt  int64  `json:"createdAt"`
	ShownAt    int64  `json:"shownAt"` // When this version of the card appeared.
	AnsweredAt int64  `json:"answeredAt,omitempty"`
	FinishedAt int64  `json:"finishedAt,omitempty"`
}

// Action makes one allowed change and says what came of it. It is called once per
// request. An error that wraps ErrNotMade means that nothing was changed; after any
// other error, such as a lost connection, nobody knows, and the owner is told so.
// It sets its own time limit and stops when ctx ends.
type Action func(ctx context.Context, r Request) (outcome string, err error)

// Edit writes the text that the owner sends into a request, which comes with its
// Payload, and returns the complete new card. It gives cards.ErrAddress for a wrong
// recipient and ErrInvalid for a request that is not a draft.
type Edit func(r Request, text cards.DraftText) (Card, error)

type Options struct {
	Path string // SQLite file
	// Report delivers a finished request to its chat. It is called one at a time and
	// again after an error or a restart, so the receiver ignores a request ID it
	// already has. A chat that no longer exists is not an error.
	Report func(context.Context, Request) error
	// Changed is called after every saved step. added marks a new request, which is
	// worth a notification. Optional.
	Changed func(r Request, added bool)
	Log     *slog.Logger
}

type Service struct {
	options    Options
	db         *sql.DB
	retryAfter time.Duration // before a report that failed

	ctx     context.Context
	cancel  context.CancelFunc
	mu      sync.Mutex // guards the fields below
	actions map[string]Action
	edits   map[string]Edit
	lasting map[string]func(Request) (Lasting, bool)
	private map[string]bool
	button  map[string]bool
	untyped map[string]bool // kinds that a typed yes is never about
	resumes map[string]bool
	check   func(Request) error
	started bool
	closed  bool
	work    sync.WaitGroup

	reporting sync.Mutex // held while reports are delivered; guards retry
	retry     *time.Timer
}

// Open reads the saved requests.
func Open(options Options) (*Service, error) {
	if options.Report == nil {
		return nil, errors.New("approvals need somewhere to report")
	}
	if options.Changed == nil {
		options.Changed = func(Request, bool) {}
	}
	options.Log = cmp.Or(options.Log, slog.Default())
	db, err := openDatabase(options.Path)
	if err != nil {
		return nil, err
	}
	s := &Service{options: options, db: db, retryAfter: time.Minute, actions: map[string]Action{}, edits: map[string]Edit{}, lasting: map[string]func(Request) (Lasting, bool){}, private: map[string]bool{}, button: map[string]bool{}, untyped: map[string]bool{}, resumes: map[string]bool{}}
	s.ctx, s.cancel = context.WithCancel(context.Background())
	return s, nil
}

// Register names the Action for a kind of change. Do this before Start.
func (s *Service) Register(kind string, action Action) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.actions[kind] = action
}

// RegisterEdit lets the owner edit a kind of change before allowing it. Do this
// before Start.
func (s *Service) RegisterEdit(kind string, edit Edit) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.edits[kind] = edit
}

// RegisterPrivate is Register for a change whose card shows what must not be kept.
// The text of the card is deleted once its outcome was reported. Its Report should
// not repeat that text either.
func (s *Service) RegisterPrivate(kind string, action Action) {
	s.Register(kind, action)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.private[kind] = true
}

// RegisterButtonOnly is Register for a change that only the owner's button in a Kami app
// allows: never a typed yes, another person, an edited card, or a permission for every run of
// a scheduled task.
func (s *Service) RegisterButtonOnly(kind string, action Action) {
	s.Register(kind, action)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.button[kind] = true
}

// NotByTyping says that a typed yes is never about requests of this kind, because they can wait
// in a chat for days. So they also do not keep it from allowing another one.
func (s *Service) NotByTyping(kind string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.untyped[kind] = true
}

func (s *Service) isUntyped(r Request) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.untyped[r.Kind]
}

func (s *Service) buttonOnly(kind string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.button[kind]
}

// Resumes says that the Action of a kind knows itself how far it came. After a restart it
// is called again with the same request, instead of leaving the outcome unclear. Do this
// before Start.
func (s *Service) Resumes(kind string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.resumes[kind] = true
}

// interrupted settles what was being carried out when the Host stopped.
func (s *Service) interrupted() error {
	list, err := s.list("state=? AND started>0", Allowed)
	if err != nil {
		return err
	}
	for _, r := range list {
		s.mu.Lock()
		resumes := s.resumes[r.Kind]
		s.mu.Unlock()
		if resumes {
			_, err = s.update("UPDATE requests SET started=0 WHERE id=?", r.ID)
		} else {
			_, err = s.update("UPDATE requests SET state=?,outcome=?,finished=?,payload=NULL WHERE id=?",
				Unclear, "Kami stopped while making this change and cannot tell whether it was made.", clock.Now().UnixMilli(), r.ID)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// CheckPerson names what looks again, just before a change that a person allowed,
// whether they still may. Do this before Start.
func (s *Service) CheckPerson(check func(Request) error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.check = check
}

func (s *Service) stillAllowed(r Request) error {
	if s.buttonOnly(r.Kind) && r.AnsweredBy != ByButton {
		return fmt.Errorf("%w: only the owner's button allows this", ErrNotMade)
	}
	s.mu.Lock()
	check := s.check
	s.mu.Unlock()
	if r.AnsweredBy != ByPerson {
		return nil
	}
	err := errors.New("nobody can tell whether this person may still allow it")
	if check != nil {
		err = check(r)
	}
	if err != nil {
		return fmt.Errorf("%w: %w", ErrNotMade, err)
	}
	return nil
}

func (s *Service) isPrivate(kind string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.private[kind]
}

func (s *Service) edit(kind string) Edit {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.button[kind] {
		return nil
	}
	return s.edits[kind]
}

func (s *Service) action(kind string) Action {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.actions[kind]
}

// Start carries out what was allowed but not begun before a restart, and delivers
// the reports that are still owed. What was being carried out becomes unclear, unless its
// kind Resumes.
func (s *Service) Start() error {
	if err := s.interrupted(); err != nil {
		return err
	}
	allowed, err := s.list("state=? AND started=0", Allowed)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.started = true
	s.mu.Unlock()
	for _, r := range allowed {
		s.background(func() { s.carryOut(r.ID) })
	}
	s.background(s.report)
	return nil
}

// Close waits for the changes being made. When ctx ends it interrupts them.
func (s *Service) Close(ctx context.Context) error {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	stop := context.AfterFunc(ctx, s.cancel)
	s.work.Wait()
	stop()
	s.cancel()
	return s.db.Close()
}

// background does nothing before Start and after Close: the next Start finds the
// same work in the database.
func (s *Service) background(work func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.started || s.closed {
		return
	}
	release := clock.Hold()
	s.work.Go(func() {
		defer release()
		work()
	})
}

// WaitText is what an agent gets back for its request.
func (r Request) WaitText() string {
	if r.State != Waiting {
		return "The owner allows this every time, so it is made now; the outcome will arrive as a message"
	}
	return r.Origin.WaitText()
}

// Create saves a request and shows it to the owner. If they allowed it for every run of its
// scheduled task, it is carried out at once.
func (s *Service) Create(in Draft) (Request, error) {
	in.Card = in.Card.clean()
	switch {
	case s.action(in.Kind) == nil:
		return Request{}, fmt.Errorf("%w: unknown kind %q", ErrInvalid, in.Kind)
	case in.Chat == "":
		return Request{}, fmt.Errorf("%w: a request belongs to a chat", ErrInvalid)
	case in.Title == "":
		return Request{}, fmt.Errorf("%w: a request needs a title", ErrInvalid)
	}
	now := clock.Now().UnixMilli()
	r := Request{ID: uuid.NewString(), Draft: in, Hash: in.fingerprint(), State: Waiting, CreatedAt: now, ShownAt: now}
	allowed, err := s.standing(r)
	if err != nil {
		return Request{}, err
	}
	if allowed {
		r.State, r.AnsweredBy, r.AnsweredAt = Allowed, ByStanding, now
	}
	if err := s.insert(r); err != nil {
		return Request{}, err
	}
	s.options.Changed(r, !allowed)
	if allowed {
		s.background(func() { s.carryOut(r.ID) })
	}
	return r, nil
}

// Revise replaces the card of a waiting request, such as a draft that was edited.
// Answers to the version before it no longer count. card is complete, with Payload.
func (s *Service) Revise(id, hash string, card Card) (Request, error) {
	r, err := s.Get(id)
	if err != nil {
		return r, err
	}
	next := r
	if next.Card = card.clean(); next.Title == "" {
		return r, fmt.Errorf("%w: a request needs a title", ErrInvalid)
	}
	next.Hash, next.ShownAt = next.fingerprint(), clock.Now().UnixMilli()
	changed, err := s.update("UPDATE requests SET title=?,reason=?,detail=?,payload=?,hash=?,shown=? WHERE id=? AND state=? AND hash=?",
		next.Title, next.Reason, next.Detail, next.Payload, next.Hash, next.ShownAt, id, Waiting, hash)
	if err != nil {
		return r, err
	}
	if !changed {
		return s.late(id)
	}
	s.options.Changed(next, false)
	return next, nil
}

// Answer records what the owner decided about the version of the card with this
// hash. The first answer counts; the same answer again is not an error. With
// ErrAnswered and ErrChanged it also returns the request as it is now.
func (s *Service) Answer(id, hash string, allow bool) (Request, error) {
	return s.answer(id, hash, allow, ByButton)
}

// AnswerByPerson is Answer for the person in Shared. The caller has checked that this
// person pressed the button and that a rule of the owner lets them decide.
func (s *Service) AnswerByPerson(id, hash string, allow bool) (Request, error) {
	r, err := s.Get(id)
	if err != nil {
		return r, err
	}
	if r.Shared == nil || r.Shared.OwnerDecides || s.buttonOnly(r.Kind) {
		return r, fmt.Errorf("%w: only the owner decides on this", ErrInvalid)
	}
	return s.answer(id, hash, allow, ByPerson)
}

func (s *Service) answer(id, hash string, allow bool, by string) (Request, error) {
	now := clock.Now().UnixMilli()
	query, args := "UPDATE requests SET state=?,answered_by=?,answered=? WHERE id=? AND state=? AND hash=?", []any{Allowed, by, now, id, Waiting, hash}
	if !allow {
		query = "UPDATE requests SET state=?,answered_by=?,answered=?,finished=?,payload=NULL WHERE id=? AND state=? AND hash=?"
		args = []any{Refused, by, now, now, id, Waiting, hash}
	}
	changed, err := s.update(query, args...)
	if err != nil {
		return Request{}, err
	}
	if !changed {
		return s.repeated(id, hash, allow)
	}
	return s.answered(id, allow)
}

// edited returns a waiting request of this version and its card with the owner's text.
func (s *Service) edited(id, hash string, text cards.DraftText) (Request, Card, error) {
	list, err := s.read("payload", "id=?", id)
	if err != nil {
		return Request{}, Card{}, err
	}
	if len(list) == 0 {
		return Request{}, Card{}, ErrNotFound
	}
	r := list[0]
	if r.State != Waiting || r.Hash != hash {
		r, err = s.late(id)
		return r, Card{}, err
	}
	edit := s.edit(r.Kind)
	if edit == nil {
		return Request{}, Card{}, fmt.Errorf("%w: this change cannot be edited", ErrInvalid)
	}
	card, err := edit(r, text)
	return r, card, err
}

// SaveEdited keeps the text that the owner wrote into the card with this hash. The
// request goes on waiting, as a new version. Its errors are those of Revise and Edit.
func (s *Service) SaveEdited(id, hash string, text cards.DraftText) (Request, error) {
	r, card, err := s.edited(id, hash, text)
	if err != nil {
		return r, err
	}
	return s.Revise(id, hash, card)
}

// AnswerEdited allows a request with the text that the owner sent, which was made
// from the card with this hash. The edit and the answer are saved in one step, so
// nothing else can be sent in between. Its errors are those of Answer and Edit.
func (s *Service) AnswerEdited(id, hash string, text cards.DraftText) (Request, error) {
	r, card, err := s.edited(id, hash, text)
	sent := editedHash(hash, text)
	if errors.Is(err, ErrChanged) || errors.Is(err, ErrAnswered) {
		return s.repeated(id, sent, true)
	}
	if err != nil {
		return r, err
	}
	card = card.clean()
	changed, err := s.update("UPDATE requests SET title=?,reason=?,detail=?,payload=?,hash=?,state=?,answered_by=?,answered=? WHERE id=? AND state=? AND hash=?",
		card.Title, card.Reason, card.Detail, card.Payload, sent, Allowed, ByButton, clock.Now().UnixMilli(), id, Waiting, hash)
	if err != nil {
		return Request{}, err
	}
	if !changed {
		return s.repeated(id, sent, true)
	}
	return s.answered(id, true)
}

// repeated accepts an answer that was already given, and otherwise says why it
// came too late.
func (s *Service) repeated(id, hash string, allow bool) (Request, error) {
	r, err := s.late(id)
	if errors.Is(err, ErrAnswered) && r.Hash == hash && r.AnsweredBy != ByWithdrawal && allow == (r.State != Refused) {
		return r, nil
	}
	return r, err
}

// answered goes on after an answer was saved.
func (s *Service) answered(id string, allow bool) (Request, error) {
	r, err := s.Get(id)
	if err == nil {
		s.options.Changed(r, false)
	}
	// The answer is saved, so it takes effect even if it could not be read back.
	if allow {
		s.background(func() { s.carryOut(id) })
	} else {
		s.background(s.report)
	}
	return r, err
}

// late explains why a waiting request with a certain hash was not there.
func (s *Service) late(id string) (Request, error) {
	r, err := s.Get(id)
	switch {
	case err != nil:
		return r, err
	case r.State == Waiting:
		return r, ErrChanged
	default:
		return r, ErrAnswered
	}
}

// Withdraw takes back the requests that match every field set in which. Those that
// are already being carried out go on. why is reported as their outcome. For a connection it
// also ends what scheduled tasks may do there without asking.
func (s *Service) Withdraw(which Origin, why string) error {
	where, args := []string{}, []any{}
	for _, field := range []struct{ column, value string }{{"chat", which.Chat}, {"task", which.Task}, {"job", which.Job}, {"duty", which.Note}, {"connection", which.Connection}} {
		if field.value != "" {
			where, args = append(where, field.column+"=?"), append(args, field.value)
		}
	}
	if len(where) == 0 {
		return fmt.Errorf("%w: say which requests to withdraw", ErrInvalid)
	}
	if which.Connection != "" && len(where) == 1 {
		if err := s.endConnection(which.Connection); err != nil {
			return err
		}
	}
	const open = "(state='" + Waiting + "' OR state='" + Allowed + "' AND started=0)"
	list, err := s.list(open+" AND "+strings.Join(where, " AND "), args...)
	if err != nil {
		return err
	}
	now := clock.Now().UnixMilli()
	for _, r := range list {
		changed, err := s.update("UPDATE requests SET state=?,answered_by=?,answered=?,finished=?,outcome=?,payload=NULL WHERE id=? AND "+open,
			Refused, ByWithdrawal, now, now, why, r.ID)
		if err != nil {
			return err
		}
		if changed {
			r.State, r.AnsweredBy, r.AnsweredAt, r.FinishedAt, r.Outcome = Refused, ByWithdrawal, now, now, why
			s.options.Changed(r, false)
		}
	}
	s.background(s.report)
	return nil
}

// carryOut makes one allowed change. Marking it as begun comes first and works
// only once, so no request is carried out twice.
func (s *Service) carryOut(id string) {
	r, err := s.Get(id)
	if err == nil {
		r.Payload, err = s.payload(id)
	}
	begun := false
	if err == nil {
		begun, err = s.update("UPDATE requests SET started=? WHERE id=? AND state=? AND started=0", clock.Now().UnixMilli(), id, Allowed)
	}
	if err != nil {
		s.options.Log.Error("begin an allowed change", "request", id, "error", err)
	}
	if !begun {
		return
	}
	outcome, err := "", fmt.Errorf("%w: this part of Kami is no longer there", ErrNotMade)
	if action := s.action(r.Kind); action != nil {
		if err = s.stillAllowed(r); err == nil {
			outcome, err = action(s.ctx, r)
		}
	}
	s.mu.Lock()
	resumes := s.resumes[r.Kind]
	s.mu.Unlock()
	if err != nil && resumes && s.ctx.Err() != nil {
		return // The next start goes on with it.
	}
	r.State, r.Outcome, r.FinishedAt, r.Payload = Done, outcome, clock.Now().UnixMilli(), nil
	if err != nil {
		if r.State, r.Outcome = Unclear, err.Error(); errors.Is(err, ErrNotMade) {
			r.State = Failed
		}
	}
	if _, err := s.update("UPDATE requests SET state=?,outcome=?,finished=?,payload=NULL WHERE id=?", r.State, r.Outcome, r.FinishedAt, id); err != nil {
		// It stays begun, so the next start reports it as unclear.
		s.options.Log.Error("save the outcome of a change", "request", id, "state", r.State, "error", err)
		return
	}
	s.options.Changed(r, false)
	s.report()
}

// report delivers every outcome that has not arrived yet, oldest first.
func (s *Service) report() {
	s.reporting.Lock()
	defer s.reporting.Unlock()
	list, err := s.list("finished>0 AND reported=0")
	for _, r := range list {
		failure := s.options.Report(s.ctx, r)
		if failure == nil {
			query := "UPDATE requests SET reported=1 WHERE id=?"
			if s.isPrivate(r.Kind) {
				query = "UPDATE requests SET reported=1,reason='',detail='' WHERE id=?"
			}
			_, failure = s.update(query, r.ID)
		}
		err = errors.Join(err, failure)
	}
	if err != nil {
		s.options.Log.Warn("report the outcome of a request; trying again later", "error", err)
		if s.retry != nil {
			s.retry.Stop()
		}
		s.retry = time.AfterFunc(s.retryAfter, func() { s.background(s.report) })
	}
}

// AnswerTyped allows the only request waiting in a chat when the owner typed just
// "yes" after it appeared, and the owner has switched this on. It reports whether
// that happened; if not, the text is an ordinary message. Requests from chats with
// other people do not count, because the owner was not talking about them here.
//
// The caller passes only what the owner typed in a Kami app, with the time the Host
// received it: nothing from channels, and nothing an agent wrote.
func (s *Service) AnswerTyped(chat, text string, at time.Time) (Request, bool, error) {
	if !slices.Contains(yes, strings.ToLower(strings.Trim(text, " \t\r\n\u00a0\u202f.!。！"))) {
		return Request{}, false, nil
	}
	if on, err := s.TypedYes(); err != nil || !on {
		return Request{}, false, err
	}
	list, err := s.list("state=? AND chat=? AND id NOT IN (SELECT request FROM shared)", Waiting, chat)
	list = slices.DeleteFunc(list, s.isUntyped)
	if err != nil || len(list) != 1 || at.UnixMilli() < list[0].ShownAt || s.buttonOnly(list[0].Kind) {
		return Request{}, false, err
	}
	r, err := s.answer(list[0].ID, list[0].Hash, true, ByTyping)
	if errors.Is(err, ErrAnswered) || errors.Is(err, ErrChanged) {
		return Request{}, false, nil // Something else happened to it just now.
	}
	return r, err == nil, err
}

// yes in the languages of the apps: English, Chinese, Spanish, Portuguese, French,
// German, Japanese and Korean.
var yes = []string{"yes", "是", "是的", "sí", "si", "sim", "oui", "ja", "はい", "네", "예"}
