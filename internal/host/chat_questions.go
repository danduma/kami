package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/clock"
	"kami/internal/localstate"
)

// ChatQuestion is a question that the harness of a chat asked the owner. It belongs to the
// chat, not to a harness, so that it survives a switch and a restart.
type ChatQuestion struct {
	ID        string    `json:"id"`
	Chat      string    `json:"chat"`
	Run       string    `json:"run,omitempty"` // the turn that asked
	Title     string    `json:"title"`
	Options   []string  `json:"options,omitempty"`
	AskedAt   time.Time `json:"askedAt"`
	Answer    string    `json:"answer,omitempty"`
	Answered  bool      `json:"answered,omitempty"`
	Delivered bool      `json:"delivered,omitempty"`
}

var errNoQuestion = errors.New("there is no such question")

// chatQuestions keeps the questions in one file. An answer is delivered to the chat once,
// as a message tagged with the question's id; the chat's next turn carries it to
// whichever harness runs the chat then.
type chatQuestions struct {
	path    string
	publish func(string, any)
	// deliver adds a message to a chat once per id and wakes it.
	deliver func(ctx context.Context, chat, id, text string) error

	mu    sync.Mutex
	items []ChatQuestion
}

func openChatQuestions(path string, publish func(string, any), deliver func(ctx context.Context, chat, id, text string) error) (*chatQuestions, error) {
	q := &chatQuestions{path: path, publish: publish, deliver: deliver}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return q, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &q.items); err != nil {
		return nil, fmt.Errorf("read the questions of chats: %w", err)
	}
	return q, nil
}

func (q *chatQuestions) saveLocked() error {
	data, err := json.Marshal(q.items)
	if err != nil {
		return err
	}
	return localstate.WritePrivate(q.path, data)
}

func (q *chatQuestions) tell(name string, question ChatQuestion) {
	if q.publish != nil {
		q.publish(name, question)
	}
}

// Ask records a question and shows it as a card on every client.
func (q *chatQuestions) Ask(chat, run, title string, options []string) (ChatQuestion, error) {
	question := ChatQuestion{ID: uuid.NewString(), Chat: chat, Run: run, Title: title, Options: options, AskedAt: clock.Now()}
	q.mu.Lock()
	q.items = append(q.items, question)
	err := q.saveLocked()
	if err != nil {
		q.items = q.items[:len(q.items)-1]
	}
	q.mu.Unlock()
	if err == nil {
		q.tell("chat.question.asked", question)
	}
	return question, err
}

// Pending lists the open questions of a chat, oldest first.
func (q *chatQuestions) Pending(chat string) []ChatQuestion {
	q.mu.Lock()
	defer q.mu.Unlock()
	out := []ChatQuestion{}
	for _, question := range q.items {
		if question.Chat == chat && !question.Answered {
			out = append(out, question)
		}
	}
	return out
}

// Answer records the owner's answer and delivers it to the chat once.
func (q *chatQuestions) Answer(ctx context.Context, id, answer string) (ChatQuestion, error) {
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return ChatQuestion{}, errors.New("the answer is empty")
	}
	q.mu.Lock()
	at := slices.IndexFunc(q.items, func(c ChatQuestion) bool { return c.ID == id })
	if at < 0 {
		q.mu.Unlock()
		return ChatQuestion{}, errNoQuestion
	}
	if !q.items[at].Answered {
		q.items[at].Answered, q.items[at].Answer = true, answer
		if err := q.saveLocked(); err != nil {
			q.items[at].Answered, q.items[at].Answer = false, ""
			q.mu.Unlock()
			return ChatQuestion{}, err
		}
	}
	question := q.items[at]
	q.mu.Unlock()
	q.tell("chat.question.answered", question)
	return question, q.deliverAnswer(ctx, question)
}

func (q *chatQuestions) deliverAnswer(ctx context.Context, question ChatQuestion) error {
	if question.Delivered || q.deliver == nil {
		return nil
	}
	text := fmt.Sprintf("The owner answered your question %s (%q): %s", question.ID, question.Title, question.Answer)
	if err := q.deliver(ctx, question.Chat, "question:"+question.ID, text); err != nil {
		return err
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if at := slices.IndexFunc(q.items, func(c ChatQuestion) bool { return c.ID == question.ID }); at >= 0 {
		q.items[at].Delivered = true
		return q.saveLocked()
	}
	return nil
}

// Redeliver delivers answers that a stopped Host recorded but did not deliver.
func (q *chatQuestions) Redeliver(ctx context.Context) error {
	q.mu.Lock()
	var due []ChatQuestion
	for _, question := range q.items {
		if question.Answered && !question.Delivered {
			due = append(due, question)
		}
	}
	q.mu.Unlock()
	var errs []error
	for _, question := range due {
		errs = append(errs, q.deliverAnswer(ctx, question))
	}
	return errors.Join(errs...)
}

// Withdraw removes the open questions of a chat, as when the owner stops its turn or
// deletes it. Delivered answers are kept until the chat goes.
func (q *chatQuestions) Withdraw(chat string, all bool) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	kept := q.items[:0]
	var gone []ChatQuestion
	for _, question := range q.items {
		if question.Chat == chat && (all || !question.Answered) {
			gone = append(gone, question)
			continue
		}
		kept = append(kept, question)
	}
	q.items = kept
	if len(gone) == 0 {
		return nil
	}
	for _, question := range gone {
		q.tell("chat.question.withdrawn", question)
	}
	return q.saveLocked()
}

// askOwner is the question tool of a CLI that runs a chat. It does not wait: the answer
// arrives as the chat's next message, so the turn ends and frees its slot.
type askOwner struct {
	questions *chatQuestions
	chat, run string
}

func (askOwner) Spec() agent.ToolSpec {
	return agent.ToolSpec{Name: "ask_owner", Description: "Ask the owner a question that blocks the work, as a card on all their devices. It returns a question_id at once; end your turn after saying briefly what you need. The answer arrives as a later message that names the question_id, even after a restart or if another harness runs the chat by then.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["question"],"properties":{"question":{"type":"string","minLength":1,"maxLength":2000},"options":{"type":"array","maxItems":8,"items":{"type":"string","minLength":1,"maxLength":200},"description":"Answers the owner can pick; they can always write another"}}}`)}
}

type askOwnerArgs struct {
	Question string   `json:"question"`
	Options  []string `json:"options"`
}

func (askOwner) decode(raw json.RawMessage) (askOwnerArgs, error) {
	var args askOwnerArgs
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&args); err != nil {
		return args, err
	}
	if strings.TrimSpace(args.Question) == "" {
		return args, errors.New("question is required")
	}
	return args, nil
}

func (t askOwner) Validate(raw json.RawMessage) error { _, err := t.decode(raw); return err }

func (t askOwner) Execute(_ context.Context, raw json.RawMessage) (string, error) {
	args, err := t.decode(raw)
	if err != nil {
		return "", err
	}
	question, err := t.questions.Ask(t.chat, t.run, args.Question, args.Options)
	if err != nil {
		return "", err
	}
	out, err := json.Marshal(map[string]string{"question_id": question.ID, "status": "pending", "next": "End your turn; the answer arrives as a message."})
	return string(out), err
}
