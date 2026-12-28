package sessionformat

import (
	"encoding/json"

	"kami/harness/clock"
)

// AppendBatch validates the complete suffix before making it visible. The
// journal remains Go-owned and is persisted separately by Flush/checkpoints.
func (s *LiveSession) AppendBatch(inputs []EventInput) ([]Event, error) {
	return s.appendInputs(inputs, clock.Now().UnixMilli())
}
func (s *LiveSession) appendInputs(inputs []EventInput, timestamp int64) ([]Event, error) {
	s.appendMu.Lock()
	defer s.appendMu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.appendInputsLocked(inputs, timestamp)
}
func (s *LiveSession) appendInputsLocked(inputs []EventInput, timestamp int64) ([]Event, error) {
	if s.closed || s.closing || s.poison {
		return nil, ErrV4UncertainWrite
	}
	surface := *s.surface
	for _, input := range inputs {
		if input.Type == "image/offload" {
			surface.projected = make(map[uint64]json.RawMessage, len(s.surface.projected))
			for key, value := range s.surface.projected {
				surface.projected[key] = value
			}
			break
		}
	}
	// Projections are driven after the entire batch is accepted, so a rejected suffix
	// cannot mutate their maps or publish partial state.
	shadow := &LiveSession{header: s.header, events: s.events, surface: &surface, inbox: s.inbox.Clone()}
	events := make([]Event, 0, len(inputs))
	for _, input := range inputs {
		event, err := shadow.appendLocked(input, timestamp)
		if err != nil {
			return nil, err
		}
		events = append(events, event)
	}
	s.events, s.surface, s.inbox = shadow.events, shadow.surface, shadow.inbox
	s.driveProjectionsLocked()
	s.forgetAppendedLocked(events)
	return cloneV4Events(events), nil
}
