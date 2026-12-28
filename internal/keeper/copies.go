package keeper

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	_ "modernc.org/sqlite"

	"kami/internal/durablefs"
)

// leftOut is what a copy of a Host's data does not have and a restore leaves as it is:
// programs and models that can be downloaded again, with the record that belongs to them,
// the socket of the recovery service, and the owner's changes to Kami, which must outlive a
// return to older data.
var leftOut = []string{
	".dsh/agents/installs", ".dsh/agents/staging", ".dsh/agents/bin", ".dsh/agents/front", ".dsh/agents/rollbacks", ".dsh/agents/socket",
	".dsh/speech-models", ".dsh/keeper", ".dsh/self",
}

const (
	copyData   = "data"
	copyRecord = "copy.json"
	unfinished = ".unfinished"
)

// CopyRecord describes a finished copy. A folder without one is not a copy.
type CopyRecord struct {
	Made  time.Time `json:"made"`
	Files int64     `json:"files"`
	Bytes int64     `json:"bytes"`
	// Damaged names databases that were already unreadable when the copy was made.
	Damaged []string `json:"damaged,omitempty"`
}

// measure counts what a copy would have.
func measure(ctx context.Context, from string, skip []string) (CopyRecord, error) {
	var out CopyRecord
	err := walk(ctx, from, skip, func(_ string, info fs.FileInfo) error {
		if info.Mode().IsRegular() {
			out.Files++
			out.Bytes += info.Size()
		}
		return nil
	})
	return out, err
}

// walk visits everything below a folder but what skip names, and no sockets or pipes.
func walk(ctx context.Context, from string, skip []string, visit func(relative string, info fs.FileInfo) error) error {
	return filepath.WalkDir(from, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		relative, err := filepath.Rel(from, path)
		if err != nil {
			return err
		}
		if slices.Contains(skip, filepath.ToSlash(relative)) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.Mode()&(fs.ModeSocket|fs.ModeNamedPipe|fs.ModeDevice|fs.ModeIrregular) != 0 {
			return nil
		}
		return visit(relative, info)
	})
}

// MakeCopy copies a folder to a new one below copies. Nothing may write to it meanwhile.
// Until the copy is complete, checked and on the disk, it does not have its name.
func MakeCopy(ctx context.Context, from, copies, name string, skip []string, now time.Time) (CopyRecord, error) {
	partial := filepath.Join(copies, name+unfinished)
	if err := errors.Join(durablefs.EnsureDirectory(copies), os.RemoveAll(partial)); err != nil {
		return CopyRecord{}, err
	}
	record, err := measure(ctx, from, skip)
	if err != nil {
		return record, err
	}
	free, err := freeSpace(copies)
	if err != nil {
		return record, err
	}
	if need := uint64(record.Bytes) + reserve; free < need {
		return record, NoRoom{Missing: need - free}
	}
	defer os.RemoveAll(partial) // It is gone after the rename.
	if err := os.Mkdir(partial, 0o700); err != nil {
		return record, err
	}
	data := filepath.Join(partial, copyData)
	if err := copyTree(ctx, from, data, skip); err != nil {
		return record, err
	}
	made, err := measure(ctx, data, nil)
	if err != nil {
		return record, err
	}
	if made.Files != record.Files || made.Bytes != record.Bytes {
		return record, fmt.Errorf("the copy has %d files with %d bytes instead of %d with %d", made.Files, made.Bytes, record.Files, record.Bytes)
	}
	if record.Damaged, err = damagedDatabases(ctx, data, partial); err != nil {
		return record, err
	}
	record.Made = now
	text, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return record, err
	}
	if err := writeDurably(filepath.Join(partial, copyRecord), text); err != nil {
		return record, err
	}
	syncDisk()
	if err := os.Rename(partial, filepath.Join(copies, name)); err != nil {
		return record, err
	}
	return record, durablefs.SyncDirectory(copies)
}

// LoadCopy makes a folder what it was when the copy was made. What skip names stays. If it
// is interrupted, the folder is not whole until it is called again.
func LoadCopy(ctx context.Context, copies, name, to string, skip []string) error {
	var record CopyRecord
	text, err := os.ReadFile(filepath.Join(copies, name, copyRecord))
	if err == nil {
		err = json.Unmarshal(text, &record)
	}
	if err != nil {
		return fmt.Errorf("%s is not a finished copy: %w", name, err)
	}
	data := filepath.Join(copies, name, copyData)
	// Look at the copy before anything is removed for it.
	found, err := measure(ctx, data, nil)
	if err != nil {
		return err
	}
	if found.Files != record.Files || found.Bytes != record.Bytes {
		return fmt.Errorf("the copy %s is damaged: %d files with %d bytes instead of %d with %d", name, found.Files, found.Bytes, record.Files, record.Bytes)
	}
	if err := clear(to, "", skip); err != nil {
		return err
	}
	if err := copyTree(ctx, data, to, nil); err != nil {
		return err
	}
	syncDisk()
	return nil
}

// clear empties a folder. Newer files beside older ones, such as the log of a database,
// would damage them.
func clear(root, relative string, skip []string) error {
	entries, err := os.ReadDir(filepath.Join(root, relative))
	if err != nil {
		return err
	}
	for _, entry := range entries {
		path := filepath.ToSlash(filepath.Join(relative, entry.Name()))
		if slices.Contains(skip, path) {
			continue
		}
		if entry.IsDir() && slices.ContainsFunc(skip, func(kept string) bool { return strings.HasPrefix(kept, path+"/") }) {
			if err := clear(root, path, skip); err != nil {
				return err
			}
			continue
		}
		if err := os.RemoveAll(filepath.Join(root, path)); err != nil {
			return err
		}
	}
	return nil
}

func copyTree(ctx context.Context, from, to string, skip []string) error {
	type inode struct{ device, number uint64 }
	linked := map[inode]string{} // files with several names stay one file
	type folder struct {
		path string
		info fs.FileInfo
	}
	var folders []folder
	err := walk(ctx, from, skip, func(relative string, info fs.FileInfo) error {
		source, target := filepath.Join(from, relative), filepath.Join(to, relative)
		stat, _ := info.Sys().(*syscall.Stat_t)
		switch {
		case info.IsDir():
			folders = append(folders, folder{target, info})
			if err := os.Mkdir(target, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
				return err
			}
			return nil
		case info.Mode()&fs.ModeSymlink != 0:
			link, err := os.Readlink(source)
			if err != nil {
				return err
			}
			if err := os.Symlink(link, target); err != nil {
				return err
			}
			return own(target, stat)
		}
		if stat != nil && stat.Nlink > 1 {
			id := inode{uint64(stat.Dev), stat.Ino}
			if first, ok := linked[id]; ok {
				return os.Link(first, target)
			}
			linked[id] = target
		}
		if err := copyFile(source, target); err != nil {
			return err
		}
		return like(target, info, stat)
	})
	// Files made in a folder change its time, and its mode may forbid making them.
	for index := len(folders) - 1; index >= 0 && err == nil; index-- {
		stat, _ := folders[index].info.Sys().(*syscall.Stat_t)
		err = like(folders[index].path, folders[index].info, stat)
	}
	return err
}

func copyFile(source, target string) error {
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	return errors.Join(err, out.Close())
}

func own(path string, stat *syscall.Stat_t) error {
	if stat == nil || os.Geteuid() != 0 {
		return nil
	}
	return os.Lchown(path, int(stat.Uid), int(stat.Gid))
}

func like(path string, info fs.FileInfo, stat *syscall.Stat_t) error {
	// A new owner takes the special bits away, so the mode comes after.
	return errors.Join(own(path, stat), os.Chmod(path, info.Mode()), os.Chtimes(path, info.ModTime(), info.ModTime()))
}

// damagedDatabases checks every SQLite file on a scratch copy, because opening one changes it.
func damagedDatabases(ctx context.Context, data, scratch string) ([]string, error) {
	var out []string
	err := walk(ctx, data, nil, func(relative string, info fs.FileInfo) error {
		if !info.Mode().IsRegular() || !isDatabase(filepath.Join(data, relative)) {
			return nil
		}
		folder, err := os.MkdirTemp(scratch, "check-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(folder)
		for _, end := range []string{"", "-wal", "-shm"} {
			if err := copyFile(filepath.Join(data, relative)+end, filepath.Join(folder, "db")+end); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
		if err := quickCheck(ctx, filepath.Join(folder, "db")); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			out = append(out, fmt.Sprintf("%s: %v", filepath.ToSlash(relative), err))
		}
		return nil
	})
	return out, err
}

func isDatabase(path string) bool {
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	var head [16]byte
	_, err = io.ReadFull(file, head[:])
	return err == nil && string(head[:]) == "SQLite format 3\x00"
}

func quickCheck(ctx context.Context, path string) error {
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		return err
	}
	defer db.Close()
	var answer string
	if err := db.QueryRowContext(ctx, "PRAGMA quick_check(1)").Scan(&answer); err != nil {
		return err
	}
	if answer != "ok" {
		return errors.New(answer)
	}
	return nil
}

// reserve stays free on the disk, because Kami goes on writing after a switch.
const reserve = 1 << 30

// NoRoom says how much space is missing.
type NoRoom struct{ Missing uint64 }

func (e NoRoom) Error() string {
	return fmt.Sprintf("there is no room for a copy of the data: %d MB more are needed", e.Missing>>20+1)
}

var freeSpace = func(folder string) (uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(folder, &stat); err != nil {
		return 0, err
	}
	return stat.Bavail * uint64(stat.Bsize), nil
}

func syncDisk() { syscall.Sync() }
