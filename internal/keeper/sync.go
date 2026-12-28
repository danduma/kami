package keeper

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

// syncTree makes a folder equal to another one and copies only what differs. The first pass can
// run while somebody works in from, and skips what goes away meanwhile. A second one, with
// everybody held, then takes a moment. The shared memory of databases is left out: SQLite
// makes it again from the log.
func syncTree(ctx context.Context, from, to string, skip []string) error {
	return syncFolder(ctx, from, to, "", skip)
}

func syncFolder(ctx context.Context, from, to, relative string, skip []string) error {
	entries, err := os.ReadDir(filepath.Join(from, relative))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	there := map[string]bool{}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		path := filepath.Join(relative, entry.Name())
		if slices.Contains(skip, filepath.ToSlash(path)) || strings.HasSuffix(path, "-shm") {
			continue
		}
		copied, err := syncEntry(ctx, from, to, path, skip)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		there[entry.Name()] = copied && err == nil
	}
	old, err := os.ReadDir(filepath.Join(to, relative))
	if err != nil {
		return err
	}
	for _, entry := range old {
		if !there[entry.Name()] {
			if err := os.RemoveAll(filepath.Join(to, relative, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func syncEntry(ctx context.Context, from, to, path string, skip []string) (bool, error) {
	source, target := filepath.Join(from, path), filepath.Join(to, path)
	info, err := os.Lstat(source)
	if err != nil {
		return false, err
	}
	stat, _ := info.Sys().(*syscall.Stat_t)
	before, missing := os.Lstat(target)
	same := missing == nil && before.Mode() == info.Mode()
	switch {
	case info.IsDir():
		if !same {
			if err := errors.Join(os.RemoveAll(target), os.Mkdir(target, 0o700)); err != nil {
				return false, err
			}
		}
		if err := syncFolder(ctx, from, to, path, skip); err != nil {
			return false, err
		}
		return true, like(target, info, stat)
	case info.Mode()&fs.ModeSymlink != 0:
		link, err := os.Readlink(source)
		if err != nil {
			return false, err
		}
		if err := errors.Join(os.RemoveAll(target), os.Symlink(link, target)); err != nil {
			return false, err
		}
		return true, own(target, stat)
	case !info.Mode().IsRegular():
		return false, nil
	case same && before.Size() == info.Size() && before.ModTime().Equal(info.ModTime()):
		return true, nil
	}
	if err := errors.Join(os.RemoveAll(target), copyFile(source, target)); err != nil {
		return false, err
	}
	return true, like(target, info, stat)
}
