package keeper

import (
	"context"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestWorkStopsBeforeTheDiskIsFull(t *testing.T) {
	real, pace := freeSpace, lookForRoom
	t.Cleanup(func() { freeSpace, lookForRoom = real, pace })
	var free atomic.Uint64
	freeSpace, lookForRoom = func(string) (uint64, error) { return free.Load(), nil }, time.Millisecond

	free.Store(least)
	own := errors.New("its own problem")
	if err := withRoom(t.Context(), "", func(context.Context) error { return own }); !errors.Is(err, own) {
		t.Fatal(err)
	}
	started := false
	err := withRoom(t.Context(), "", func(ctx context.Context) error {
		started = ctx.Err() == nil
		free.Store(least - 1)
		<-ctx.Done()
		return ctx.Err()
	})
	if !started || !errors.Is(err, errFull) {
		t.Fatal(started, err)
	}
	// What was done by then counts.
	if err := withRoom(t.Context(), "", func(ctx context.Context) error { <-ctx.Done(); return nil }); err != nil {
		t.Fatal(err)
	}
	// The owner who stops it does not read about the disk.
	free.Store(least)
	ctx, stop := context.WithCancel(t.Context())
	stop()
	if err := withRoom(ctx, "", func(ctx context.Context) error { return ctx.Err() }); !errors.Is(err, context.Canceled) || errors.Is(err, errFull) {
		t.Fatal(err)
	}
}

func TestNoRoomSaysWhatIsMissing(t *testing.T) {
	if text := (NoRoom{Missing: 3 << 29, Beside: firstBuild}).Error(); !strings.Contains(text, "about 9 GB") || !strings.Contains(text, "1.5 GB more") {
		t.Fatal(text)
	}
	if text := (NoRoom{Missing: 5 << 20}).Error(); !strings.Contains(text, "6 MB more") {
		t.Fatal(text)
	}
}
