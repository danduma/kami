package sessionformat

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"sync"
	"testing"
)

type projectionJournal struct{ fail error }

func (j *projectionJournal) Append(context.Context, []Event) error { return j.fail }
func (*projectionJournal) Close() error                            { return nil }
func projectionSession(t testing.TB) *LiveSession {
	t.Helper()
	s, err := NewLiveSession(Header{Type: "session", Version: 4, ID: "projection", CreatedAt: 1}, &projectionJournal{})
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func paddingInput() EventInput {
	return EventInput{Type: "test/padding", Data: json.RawMessage(`{"payload":"padding"}`), Ignorable: true}
}

func TestProjectionConsumesEachPrefixOnceAndSeparatesDurability(t *testing.T) {
	s := projectionSession(t)
	calls := 0
	def := &ProjectionDefinition[int]{Key: "count", Version: 1, Init: func(Header, uint64) int { return 0 }, Apply: func(n int, _ Event) (int, error) { calls++; return n + 1, nil }}
	for range 3 {
		if _, err := s.Append(paddingInput()); err != nil {
			t.Fatal(err)
		}
	}
	h, err := RegisterProjection(s, def)
	if err != nil {
		t.Fatal(err)
	}
	get := func(cut ProjectionCut) int {
		v, err := ReadProjection(h, cut, func(n int) int { return n })
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	if calls != 3 || get(LiveCut) != 3 || get(DurableCut) != 0 {
		t.Fatalf("initial calls=%d", calls)
	}
	for range 10 {
		if get(LiveCut) != 3 {
			t.Fatal("changed")
		}
	}
	if calls != 3 {
		t.Fatalf("replayed cached prefix: %d", calls)
	}
	if _, err := s.Append(paddingInput()); err != nil {
		t.Fatal(err)
	}
	if calls != 4 || get(DurableCut) != 0 {
		t.Fatal("live event leaked into durable state")
	}
	if err := s.Flush(context.Background()); err != nil {
		t.Fatal(err)
	}
	if get(DurableCut) != 4 || calls != 8 {
		t.Fatalf("durable catchup calls=%d", calls)
	}
	if get(DurableCut) != 4 || calls != 8 {
		t.Fatal("durable prefix was replayed twice")
	}
	conflict := *def
	if _, err := RegisterProjection(s, &conflict); err == nil {
		t.Fatal("conflicting owner accepted")
	}
}

func TestARejectedBatchReachesNoProjection(t *testing.T) {
	s := projectionSession(t)
	def := &ProjectionDefinition[map[string]int]{Key: "mutable-count", Version: 1, Init: func(Header, uint64) map[string]int { return map[string]int{} }, Apply: func(s map[string]int, e Event) (map[string]int, error) { s[e.Type]++; return s, nil }}
	h, err := RegisterProjection(s, def)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.AppendBatch([]EventInput{paddingInput(), {Type: "test/required", Data: json.RawMessage(`{}`)}}); err == nil {
		t.Fatal("invalid suffix accepted")
	}
	count, err := ReadProjection(h, LiveCut, func(v map[string]int) int { return v["test/padding"] })
	if err != nil || count != 0 || len(s.Events()) != 0 {
		t.Fatal("rejected suffix drove mutable domain state")
	}
}

func TestProjectionConcurrentReadsAndFlush(t *testing.T) {
	s := projectionSession(t)
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 100 {
				_, _ = s.Usage()
				_ = s.Permission()
				_ = s.TurnBoundary(LiveCut)
				_ = s.DurableActivity()
			}
		})
	}
	wg.Go(func() {
		for range 100 {
			if _, err := s.Append(paddingInput()); err != nil {
				t.Error(err)
			}
			if err := s.Flush(context.Background()); err != nil {
				t.Error(err)
			}
		}
	})
	wg.Wait()
}

func TestProjectionConfirmedRollbackDoesNotAdvanceDurableCut(t *testing.T) {
	s := projectionSession(t)
	journal := s.journal.(*projectionJournal)
	def := &ProjectionDefinition[int]{Key: "durable-count", Version: 1, Init: func(Header, uint64) int { return 0 }, Apply: func(n int, _ Event) (int, error) { return n + 1, nil }}
	h, err := RegisterProjection(s, def)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Append(paddingInput()); err != nil {
		t.Fatal(err)
	}
	journal.fail = ErrV4WriteRolledBack
	if err := s.Flush(context.Background()); err == nil {
		t.Fatal("expected rollback")
	}
	value, err := ReadProjection(h, DurableCut, func(v int) int { return v })
	if err != nil || value != 0 {
		t.Fatal("failed flush exposed a phantom durable event")
	}
	journal.fail = nil
	if err := s.Flush(context.Background()); err != nil {
		t.Fatal(err)
	}
	value, err = ReadProjection(h, DurableCut, func(v int) int { return v })
	if err != nil || value != 1 {
		t.Fatal("confirmed retry failed to advance exactly once")
	}
}

func TestModelSurfaceKeepsOnlyCurrentContextMetadata(t *testing.T) {
	s := projectionSession(t)
	message := func(id, text string) json.RawMessage {
		raw, _ := json.Marshal(map[string]any{"id": id, "role": "user", "source": map[string]string{"kind": "user"}, "content": []map[string]string{{"type": "text", "text": text}}})
		return raw
	}
	if _, err := s.Append(EventInput{Type: "user/message", Data: message("first", "old"), SurfaceOp: json.RawMessage(`"append"`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Append(EventInput{Type: "user/message", Data: message("second", "new"), SurfaceOp: json.RawMessage(`{"op":"replace","startSeq":0,"endSeq":0}`), SourceEventSeqs: []uint64{0}}); err != nil {
		t.Fatal(err)
	}
	diagnostic, err := s.Surface()
	if err != nil {
		t.Fatal(err)
	}
	current, err := s.ModelSurface()
	if err != nil {
		t.Fatal(err)
	}
	if len(diagnostic.Replacements) != 1 || len(current.Replacements) != 0 || len(current.NodeTypes) != 1 || len(current.NodeMessages) != 1 || len(current.Messages) != 1 || !reflect.DeepEqual(current.Messages, diagnostic.Messages) {
		t.Fatal("model view lost context or retained history diagnostics")
	}
	current.NodeMessages[1][0] = '!'
	again, err := s.ModelSurface()
	if err != nil || again.NodeMessages[1][0] == '!' {
		t.Fatal("model node data aliases the live log")
	}
}

func BenchmarkSessionProjectionReadsAndAppend(b *testing.B) {
	for _, count := range []int{1000, 10000, 100000} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			s := projectionSession(b)
			for range count {
				if _, err := s.Append(paddingInput()); err != nil {
					b.Fatal(err)
				}
			}
			if err := s.Flush(b.Context()); err != nil {
				b.Fatal(err)
			}
			if _, err := s.Usage(); err != nil {
				b.Fatal(err)
			}
			b.Run("permission", func(b *testing.B) {
				b.ReportAllocs()
				for b.Loop() {
					_ = s.Permission()
				}
			})
			b.Run("usage", func(b *testing.B) {
				b.ReportAllocs()
				for b.Loop() {
					if _, err := s.Usage(); err != nil {
						b.Fatal(err)
					}
				}
			})
			b.Run("unrelated-append", func(b *testing.B) {
				input := paddingInput()
				b.ReportAllocs()
				for b.Loop() {
					if _, err := s.Append(input); err != nil {
						b.Fatal(err)
					}
				}
			})
			for _, size := range []int{1, 32} {
				b.Run(fmt.Sprintf("batch-%d", size), func(b *testing.B) {
					inputs := make([]EventInput, size)
					for i := range inputs {
						inputs[i] = paddingInput()
					}
					b.ReportAllocs()
					for b.Loop() {
						if _, err := s.AppendBatch(inputs); err != nil {
							b.Fatal(err)
						}
					}
				})
			}
		})
	}
}
