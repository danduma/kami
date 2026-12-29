package keeper

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"kami/internal/keeper/protocol"
)

// What the work on a version takes on Docker's disk, besides a copy of the data. The first one
// also makes the image for the checks (2.6 GB), fills their caches (1 GB) and those of the build
// (3.5 GB); the packages that the checks install (1.5 GB) go away again. docs/changing-kami.md
// and the manual name these sizes too.
const (
	firstBuild = uint64(9 << 30)
	laterBuild = uint64(4 << 30)
	fetching   = uint64(6 << 30) // a release whose images share nothing with the installed ones
)

// The work ends when less than this is free. Kami's own data is on the same disk, and nothing of
// it can be saved once that is full.
const least = uint64(1 << 30)

var lookForRoom = 2 * time.Second

var errFull = errors.New("Docker's disk was nearly full, so the work was stopped before that could harm Kami; make room and try again")

// buildingTakes is what the next version takes.
func (s *Service) buildingTakes(ctx context.Context) uint64 {
	if _, err := s.at.engine.image(ctx, checkName+":"+s.at.project); err != nil {
		return firstBuild
	}
	return laterBuild
}

// room tells the Host what is free and needed, so that Kami can say it before anybody waits for
// a change that cannot be built.
func (s *Service) room(ctx context.Context) *protocol.Room {
	free, err := freeSpace(s.at.folder)
	if err != nil {
		return nil
	}
	return &protocol.Room{Free: free, Needed: s.buildingTakes(ctx) + least}
}

// withRoom does something that fills the disk, and stops it before the disk is full.
func withRoom(ctx context.Context, folder string, do func(context.Context) error) error {
	ctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	look, pace := freeSpace, lookForRoom // It may look once more after this has returned.
	go func() {
		for {
			if free, err := look(folder); err == nil && free < least {
				stop(errFull)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(pace):
			}
		}
	}()
	err := do(ctx)
	if err != nil && errors.Is(context.Cause(ctx), errFull) {
		return errFull
	}
	return err
}

// NoRoom says how much space is missing.
type NoRoom struct {
	Missing uint64
	Beside  uint64 // what the work on a version takes, if it is not only about a copy
}

func (e NoRoom) Error() string {
	if e.Beside > 0 {
		return fmt.Sprintf("Docker's disk has too little room: the work takes about %d GB and a copy of the data, and %.1f GB more have to be free", e.Beside>>30, math.Ceil(float64(e.Missing)/(1<<30)*10)/10)
	}
	return fmt.Sprintf("there is no room for a copy of the data: %d MB more are needed", e.Missing>>20+1)
}
