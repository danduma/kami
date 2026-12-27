package host

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"kami/internal/durablefs"
	"kami/internal/localstate"
)

//go:embed skills/plugin-builder
var pluginBuilderFiles embed.FS

// seedPluginBuilder gives Kami and the CLI agents the skill for making plugins. It
// describes this version of Kami, so it follows updates until the owner changes or deletes
// it. The marker holds what was written last.
func seedPluginBuilder(home, agents string) error {
	bundle, err := fs.Sub(pluginBuilderFiles, "skills/plugin-builder")
	if err != nil {
		return err
	}
	for name, parent := range map[string]string{".plugin-builder-version": home, ".plugin-builder-shared": agents} {
		if parent == "" {
			continue
		}
		if err := seedSkillFolder(bundle, filepath.Join(parent, "skills", "plugin-builder"), filepath.Join(home, name)); err != nil {
			return err
		}
	}
	return nil
}

func seedSkillFolder(bundle fs.FS, target, marker string) error {
	want, err := folderDigest(bundle)
	if err != nil {
		return err
	}
	written, err := os.ReadFile(marker)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if string(written) == want {
		return nil
	}
	first := err != nil
	if _, err := os.Lstat(target); err == nil {
		now, err := folderDigest(os.DirFS(target))
		if err != nil {
			return err
		}
		if first || now != string(written) {
			return nil // It is the owner's.
		}
	} else if !first {
		return nil // The owner deleted it.
	}
	if err := durablefs.EnsureDirectory(filepath.Dir(target)); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(filepath.Dir(filepath.Dir(target)), ".skill-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err := copySkillCreator(bundle, stage); err != nil {
		return err
	}
	if err := errors.Join(os.RemoveAll(target), os.Rename(stage, target)); err != nil {
		return err
	}
	return localstate.WritePrivate(marker, []byte(want))
}

func folderDigest(files fs.FS) (string, error) {
	sum := sha256.New()
	err := fs.WalkDir(files, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}
		fmt.Fprintf(sum, "%s %d\n", name, len(data))
		_, _ = sum.Write(data)
		return nil
	})
	return hex.EncodeToString(sum.Sum(nil)), err
}
