package agentfs

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

// PresentedPath resolves a path within a Session workspace.
func PresentedPath(workspace, cwd, path string) (string, string, error) {
	if !filepath.IsAbs(workspace) || !filepath.IsAbs(cwd) {
		return "", "", os.ErrInvalid
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(cwd, path)
	}
	path = filepath.Clean(path)
	rel, err := filepath.Rel(workspace, path)
	if err != nil || rel == "." || !filepath.IsLocal(rel) {
		return "", "", os.ErrPermission
	}
	return path, rel, nil
}

// OpenPresented uses the same workspace boundary at declaration and download.
func OpenPresented(workspace, rel string) (*os.File, os.FileInfo, error) {
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return nil, nil, err
	}
	defer root.Close()
	file, err := root.OpenFile(rel, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		if err == nil {
			err = errors.New("not a regular file")
		}
		return nil, nil, err
	}
	return file, info, nil
}

// ReplacePresented writes a presented file anew, in one step and with the rights and the
// owner that it had, so that whoever made it can go on with it.
func ReplacePresented(workspace, rel string, data []byte) error {
	old, info, err := OpenPresented(workspace, rel)
	if err != nil {
		return err
	}
	old.Close()
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return err
	}
	defer root.Close()
	next := filepath.Join(filepath.Dir(rel), ".kami-"+rand.Text())
	file, err := root.OpenFile(next, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return err
	}
	_, err = file.Write(data)
	if owner, ok := info.Sys().(*syscall.Stat_t); ok && err == nil && os.Geteuid() == 0 {
		err = file.Chown(int(owner.Uid), int(owner.Gid))
	}
	if err == nil {
		err = file.Chmod(info.Mode().Perm())
	}
	if err == nil {
		err = file.Sync()
	}
	if err = errors.Join(err, file.Close()); err == nil {
		err = root.Rename(next, rel)
	}
	if err != nil {
		_ = root.Remove(next)
	}
	return err
}
