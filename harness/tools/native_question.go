package tools

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"kami/harness/agent"
	"kami/harness/interaction"
)

// NativeAskUserQuestion uses the upstream timed tool shape. The v4 log
// contains its tool/call and tool/result, never custom question events.
type NativeAskUserQuestion struct{ Questions *interaction.NativeQuestions }

func (t NativeAskUserQuestion) Spec() agent.ToolSpec { return askUserQuestionSpec() }

func (t NativeAskUserQuestion) Validate(raw json.RawMessage) error {
	if t.Questions == nil {
		return interaction.ErrUnavailable
	}
	_, _, err := decodeAskQuestionArgs(raw)
	return err
}

func (t NativeAskUserQuestion) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	if err := t.Validate(raw); err != nil {
		return "", err
	}
	questions, timeout, err := decodeAskQuestionArgs(raw)
	if err != nil {
		return "", err
	}
	turn, step, ok := agent.ToolPositionFromContext(ctx)
	if !ok {
		return "", errors.New("ask_user_question requires an active Agent tool call")
	}
	callID, ok := agent.ToolCallIDFromContext(ctx)
	if !ok {
		return "", errors.New("ask_user_question requires a durable tool-call identity")
	}
	if timeout == -1 {
		answer, err := t.Questions.Ask(ctx, turn, step, callID, questions)
		if err != nil {
			return "", err
		}
		encoded, err := json.Marshal(answer)
		return string(encoded), err
	}
	answer, pending, err := t.Questions.AskTimed(ctx, turn, step, callID, questions, time.Duration(timeout)*time.Second)
	if err != nil {
		return "", err
	}
	if pending {
		encoded, err := json.Marshal(map[string]any{
			"pending": true, "callId": callID,
			"message": "No answer batch arrived before the timeout. This is pending, not a skipped answer. Continue useful independent work. The user can still answer; their reply will be a user message identified as answer_to_pending_question with this callId and the original questions. Do not treat this as permission.",
		})
		return string(encoded), err
	}
	encoded, err := json.Marshal(answer)
	return string(encoded), err
}
