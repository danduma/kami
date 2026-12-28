package selfchange

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"

	"kami/internal/durablefs"
)

// Source keeps the source of the releases and of the owner's changes, in a repository that
// only the Host reaches. Whoever works on a change does so in a clone. Git runs here with
// settings of its own and never with those of a clone, so nothing in one can start a program.
type Source struct{ folder string }

// NewSource uses a folder in Kami's private data.
func NewSource(folder string) *Source { return &Source{folder} }

func (s *Source) repository() string { return filepath.Join(s.folder, "source.git") }

// Work is the folder in which one change is made. cliagents.Folders.Changes names the same.
func (s *Source) Work(id string) string { return filepath.Join(s.folder, "work", id) }

func (s *Source) git(ctx context.Context, more []string, input io.Reader, arguments ...string) (string, error) {
	command := exec.CommandContext(ctx, "git", append([]string{"--git-dir=" + s.repository()}, arguments...)...)
	command.Dir = s.folder
	// The same source always gives the same commit, so its name can be compared.
	command.Env = append([]string{"PATH=" + os.Getenv("PATH"), "HOME=" + s.folder, "LC_ALL=C", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_ATTR_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0", "GIT_NO_REPLACE_OBJECTS=1", "GIT_AUTHOR_NAME=Kami", "GIT_AUTHOR_EMAIL=kami@localhost",
		"GIT_COMMITTER_NAME=Kami", "GIT_COMMITTER_EMAIL=kami@localhost", "GIT_AUTHOR_DATE=1700000000 +0000", "GIT_COMMITTER_DATE=1700000000 +0000"}, more...)
	var out, problem bytes.Buffer
	command.Stdin, command.Stdout, command.Stderr = input, &out, &problem
	if err := command.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return out.String(), fmt.Errorf("git %s: %w: %s", arguments[0], err, strings.TrimSpace(problem.String()))
	}
	return out.String(), nil
}

func (s *Source) prepare(ctx context.Context) error {
	if _, err := os.Stat(filepath.Join(s.repository(), "HEAD")); err == nil {
		return nil
	}
	if err := durablefs.EnsureDirectory(s.repository()); err != nil {
		return err
	}
	_, err := s.git(ctx, nil, nil, "init", "--quiet", "--bare")
	return err
}

// Release takes in the source of a release, as the tar archive that the recovery service
// gives, and returns its commit.
func (s *Source) Release(ctx context.Context, name string, archive io.Reader) (string, error) {
	if err := s.prepare(ctx); err != nil {
		return "", err
	}
	folder, err := os.MkdirTemp(s.folder, "release-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(folder)
	if err := unpack(archive, folder); err != nil {
		return "", fmt.Errorf("the source of the release: %w", err)
	}
	commit, err := s.commit(ctx, folder, "", "Release")
	if err != nil {
		return "", err
	}
	_, err = s.git(ctx, nil, nil, "update-ref", "refs/releases/"+name, commit)
	return commit, err
}

// Released is the commit of a release that is here, or empty.
func (s *Source) Released(ctx context.Context, name string) (string, error) {
	if err := s.prepare(ctx); err != nil {
		return "", err
	}
	return s.ref(ctx, "refs/releases/"+name)
}

func (s *Source) ref(ctx context.Context, name string) (string, error) {
	out, err := s.git(ctx, nil, nil, "for-each-ref", "--format=%(objectname)", name)
	return strings.TrimSpace(out), err
}

// commit saves a folder as it is. What its own .gitignore leaves out stays out.
func (s *Source) commit(ctx context.Context, folder, parent, message string) (string, error) {
	index := filepath.Join(folder, "..", filepath.Base(folder)+".index")
	defer os.Remove(index)
	more := []string{"GIT_INDEX_FILE=" + index}
	if parent != "" { // Only what changed is read then.
		if _, err := s.git(ctx, more, nil, "read-tree", parent); err != nil {
			return "", err
		}
	}
	if _, err := s.git(ctx, more, nil, "--work-tree="+folder, "add", "--all"); err != nil {
		return "", err
	}
	files, err := s.git(ctx, more, nil, "ls-files", "--stage", "-z")
	if err != nil {
		return "", err
	}
	for _, file := range strings.Split(files, "\x00") {
		if strings.HasPrefix(file, "160000 ") {
			return "", fmt.Errorf("the change has another repository in it: %s", file[strings.Index(file, "\t")+1:])
		}
	}
	tree, err := s.git(ctx, more, nil, "write-tree")
	if err != nil {
		return "", err
	}
	return s.save(ctx, strings.TrimSpace(tree), parent, message)
}

func (s *Source) save(ctx context.Context, tree, parent, message string) (string, error) {
	arguments := []string{"commit-tree", tree, "-F", "-"}
	if parent != "" {
		arguments = append(arguments, "-p", parent)
	}
	commit, err := s.git(ctx, nil, strings.NewReader(message), arguments...)
	return strings.TrimSpace(commit), err
}

// Open makes the folder for a change that begins at a commit. One that is there stays.
func (s *Source) Open(ctx context.Context, id, base string) (string, error) {
	folder := s.Work(id)
	if _, err := os.Stat(folder); err == nil {
		return folder, nil
	}
	if _, err := s.git(ctx, nil, nil, "update-ref", "refs/changes/"+id+"/base", base); err != nil {
		return "", err
	}
	fresh := folder + ".new" // so that a crash leaves no half of one
	if err := errors.Join(os.RemoveAll(fresh), durablefs.EnsureDirectory(filepath.Dir(folder))); err != nil {
		return "", err
	}
	for _, step := range [][]string{
		{"init", "--quiet", fresh},
		{"-C", fresh, "fetch", "--quiet", "--depth=1", "file://" + s.repository(), "refs/changes/" + id + "/base"},
		{"-C", fresh, "checkout", "--quiet", "-b", "change", "FETCH_HEAD"},
	} {
		command := exec.CommandContext(ctx, "git", step...)
		command.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + s.folder, "LC_ALL=C", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null"}
		if out, err := command.CombinedOutput(); err != nil {
			return "", fmt.Errorf("make a copy of the source: %w: %s", err, bytes.TrimSpace(out))
		}
	}
	return folder, os.Rename(fresh, folder)
}

// Take saves what was made in the folder of a change as one commit on base, and lists the
// files that differ. With no difference the commit is base.
func (s *Source) Take(ctx context.Context, id, base, message string) (commit string, files []string, err error) {
	if commit, err = s.commit(ctx, s.Work(id), base, message); err != nil {
		return "", nil, err
	}
	if files, err = s.Files(ctx, base, commit); err != nil {
		return "", nil, err
	}
	if len(files) == 0 {
		return base, nil, nil
	}
	_, err = s.git(ctx, nil, nil, "update-ref", "refs/changes/"+id+"/tip", commit)
	return commit, files, err
}

// Close removes the folder of a change. Its commits stay.
func (s *Source) Close(id string) error {
	if id == "" || filepath.Base(id) != id {
		return fmt.Errorf("%q is not a change", id)
	}
	return os.RemoveAll(s.Work(id))
}

// Files lists what differs between two commits.
func (s *Source) Files(ctx context.Context, from, to string) ([]string, error) {
	out, err := s.git(ctx, nil, nil, "diff-tree", "-r", "-z", "--no-renames", "--name-only", from, to)
	return slices.DeleteFunc(strings.Split(out, "\x00"), func(name string) bool { return name == "" }), err
}

// Diff is the difference between two commits, up to a number of bytes.
func (s *Source) Diff(ctx context.Context, from, to string, limit int) (string, error) {
	out, err := s.git(ctx, nil, nil, "diff-tree", "-r", "-p", "--no-ext-diff", "--no-textconv", from, to)
	if len(out) > limit {
		out = strings.ToValidUTF8(out[:limit], "") + "\n… and more"
	}
	return out, err
}

// Span is one change: what differs between two commits.
type Span struct{ ID, Base, Tip string }

// Conflict says that a change does not fit to what it is put on.
type Conflict struct {
	ID    string
	Files []string
}

func (c Conflict) Error() string {
	return "the change does not fit to this version of Kami: " + strings.Join(c.Files, ", ")
}

// Compose puts changes on a release, one after the other, and returns the last commit. The
// result does not depend on which release they were made for. already names those that the
// release has. It returns a Conflict for the first that does not fit.
func (s *Source) Compose(ctx context.Context, release string, changes []Span) (commit string, already []string, err error) {
	now := release
	for _, change := range changes {
		if change.Base == change.Tip {
			already = append(already, change.ID)
			continue
		}
		if change.Base == now {
			now = change.Tip
			continue
		}
		out, err := s.git(ctx, nil, nil, "merge-tree", "--write-tree", "--name-only", "--no-messages", "--merge-base="+change.Base, now, change.Tip)
		var ended *exec.ExitError
		lines := strings.Split(strings.TrimSpace(out), "\n")
		if errors.As(err, &ended) && ended.ExitCode() == 1 {
			return "", nil, Conflict{change.ID, lines[1:]}
		}
		if err != nil {
			return "", nil, err
		}
		tree, err := s.git(ctx, nil, nil, "rev-parse", now+"^{tree}")
		if err != nil {
			return "", nil, err
		}
		if strings.TrimSpace(tree) == lines[0] {
			already = append(already, change.ID)
			continue
		}
		if now, err = s.save(ctx, lines[0], now, "Change "+change.ID); err != nil {
			return "", nil, err
		}
	}
	return now, already, nil
}

// Keep names a commit, so that Git never removes it.
func (s *Source) Keep(ctx context.Context, version, commit string) error {
	_, err := s.git(ctx, nil, nil, "update-ref", "refs/versions/"+version, commit)
	return err
}

// Archive writes the files of a commit as a tar archive.
func (s *Source) Archive(ctx context.Context, commit, path string) error {
	_, err := s.git(ctx, nil, nil, "archive", "--format=tar", "--output="+path, commit)
	return err
}

func unzip(path, folder string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	reader, err := gzip.NewReader(file)
	if err != nil {
		return err
	}
	return unpack(reader, folder)
}

// unpack writes an archive into an empty folder. Only files, folders and links inside it can
// be in the source of a release.
func unpack(archive io.Reader, folder string) error {
	root, err := os.OpenRoot(folder)
	if err != nil {
		return err
	}
	defer root.Close()
	links := map[string]string{}
	reader := tar.NewReader(archive)
	for {
		entry, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		name := filepath.Clean(entry.Name)
		if name == "." {
			continue
		}
		if !filepath.IsLocal(name) {
			return fmt.Errorf("%q leads outside", entry.Name)
		}
		switch entry.Typeflag {
		case tar.TypeDir:
			err = root.MkdirAll(name, 0o700)
		case tar.TypeSymlink:
			links[name] = entry.Linkname // made last, so that nothing is written through one
		case tar.TypeReg:
			if err = root.MkdirAll(filepath.Dir(name), 0o700); err != nil {
				return err
			}
			var file *os.File
			if file, err = root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600|os.FileMode(entry.Mode)&0o100); err == nil {
				_, err = io.Copy(file, reader)
				err = errors.Join(err, file.Close())
			}
		case tar.TypeXGlobalHeader:
		default:
			err = fmt.Errorf("%q is neither a file nor a folder", entry.Name)
		}
		if err != nil {
			return err
		}
	}
	for name, target := range links {
		if err := errors.Join(root.MkdirAll(filepath.Dir(name), 0o700), root.Symlink(target, name)); err != nil {
			return err
		}
	}
	return nil
}
