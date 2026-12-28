package schedule

import (
	"context"
	"testing"
	"time"
)

func TestNothingIsDeliveredOnTimeWhileTheServiceRests(t *testing.T) {
	delivered := make(chan string, 1)
	service, err := NewService(&memoryStore{document: Document{Version: 1}}, func(context.Context, string) (string, error) {
		delivered <- "message"
		return "message", nil
	})
	if err != nil {
		t.Fatal(err)
	}
	service.Rest(true)
	if err := service.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	defer service.Close()
	past := time.Now().Add(-time.Hour)
	if _, err := service.Create(t.Context(), func(time.Time) (Record, error) { return NewAfter("a", "Check", "Check it", 60, past) }); err != nil {
		t.Fatal(err)
	}
	select {
	case <-delivered:
		t.Fatal("a task came while the service rests")
	case <-time.After(300 * time.Millisecond):
	}
	service.Rest(false)
	select {
	case <-delivered:
	case <-time.After(5 * time.Second):
		t.Fatal("what was due did not come afterwards")
	}
}
