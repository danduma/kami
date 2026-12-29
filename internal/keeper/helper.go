package keeper

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/internal/durablefs"
)

// Help is what the service runs in a container of its own, with the data at /data.
func Help(ctx context.Context, action, kind, account, name string, beside uint64) error {
	skip := []string(nil)
	if kind == roleHost {
		skip = leftOut
	}
	if action == "reach" { // It has no data; the name is an address.
		return reach(ctx, name)
	}
	copies := filepath.Join(dataMount, copiesFolder, account)
	switch action {
	case "room":
		record, err := measure(ctx, redisData, skip)
		if err != nil {
			return err
		}
		free, err := freeSpace(dataMount)
		if need := uint64(record.Bytes) + reserve + beside; err == nil && free < need {
			err = NoRoom{need - free, beside}
		}
		return err
	case "copy":
		record, err := MakeCopy(ctx, redisData, copies, name+"-"+kind, skip, time.Now())
		if err == nil {
			fmt.Printf("%d files, %d bytes, damaged before: %s\n", record.Files, record.Bytes, strings.Join(record.Damaged, "; "))
		}
		return err
	case "sync": // for a trial; see trial.go
		return syncTree(ctx, redisData, trialData, skip)
	case "load":
		return LoadCopy(ctx, copies, name+"-"+kind, redisData, skip)
	}
	return errors.New("unknown action " + action)
}

// keptCopies is how many of the others stay, before the next one is made.
const keptCopies = 2

// prune removes copies that nobody can want any more: all but the newest ones and those
// that are named. A copy can have a part for the Host and one for Redis.
func prune(folder string, named []string) error {
	entries, err := os.ReadDir(folder)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var names []string
	for _, entry := range entries {
		name := strings.TrimSuffix(strings.TrimSuffix(entry.Name(), "-"+roleHost), "-"+roleRedis)
		if !strings.HasSuffix(name, unfinished) && !slices.Contains(names, name) && !slices.Contains(named, name) {
			names = append(names, name)
		}
	}
	slices.Sort(names) // they begin with their time
	keep := append(slices.Clone(named), names[max(0, len(names)-keptCopies):]...)
	for _, entry := range entries {
		if !slices.ContainsFunc(keep, func(name string) bool { return name != "" && strings.HasPrefix(entry.Name(), name+"-") }) {
			if err := os.RemoveAll(filepath.Join(folder, entry.Name())); err != nil {
				return err
			}
		}
	}
	return durablefs.SyncDirectory(folder)
}
