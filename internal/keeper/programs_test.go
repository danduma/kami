package keeper

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kami/internal/keeper/protocol"
)

func listProgram() protocol.Program {
	image := "docker.io/example/list@sha256:" + strings.Repeat("a", 64)
	return protocol.Program{ID: "list", Name: "List", Version: "1", Parts: []protocol.Part{
		{Name: "db", Image: image, Memory: 64 << 20, Volumes: map[string]string{"db": "/var/lib/data"}},
		{Name: "app", Image: image, Memory: 64 << 20, Volumes: map[string]string{"files": "/srv/files"}, Env: map[string]string{"URL": "http://localhost:{{port}}"}},
	}, Door: protocol.Door{Part: "app", Port: 9000, Path: "/health"}, Memory: 128 << 20, Disk: 1 << 30}
}

func TestAProgramCannotAskForMoreThanItNeeds(t *testing.T) {
	if err := proper(listProgram()); err != nil {
		t.Fatal(err)
	}
	for what, change := range map[string]func(*protocol.Program){
		"an image that can change":  func(p *protocol.Program) { p.Parts[0].Image = "docker.io/example/list:latest" },
		"a folder of the computer":  func(p *protocol.Program) { p.Parts[0].Volumes = map[string]string{"/": "/host"} },
		"a volume of Kami":          func(p *protocol.Program) { p.Parts[0].Volumes = map[string]string{"../kami_keeper-data": "/data"} },
		"a volume over all":         func(p *protocol.Program) { p.Parts[0].Volumes = map[string]string{"db": "/"} },
		"the system's own folders":  func(p *protocol.Program) { p.Parts[0].Files = map[string]string{"/proc/sys/x": "1"} },
		"a path that climbs":        func(p *protocol.Program) { p.Parts[0].Files = map[string]string{"/etc/../../x": "1"} },
		"two parts of one name":     func(p *protocol.Program) { p.Parts[1].Name = "db" },
		"an ID that is a path":      func(p *protocol.Program) { p.ID = "../x" },
		"no limit for memory":       func(p *protocol.Program) { p.Parts[0].Memory = 0 },
		"a door that is not there":  func(p *protocol.Program) { p.Door.Part = "web" },
		"a variable with a newline": func(p *protocol.Program) { p.Parts[0].Env = map[string]string{"A\nB": "1"} },
	} {
		p := listProgram()
		change(&p)
		if proper(p) == nil {
			t.Errorf("%s was allowed", what)
		}
	}
}

func programCopyOf(t *testing.T, about string, entries ...tar.Header) []byte {
	t.Helper()
	var out bytes.Buffer
	zip := gzip.NewWriter(&out)
	in := tar.NewWriter(zip)
	write := func(header tar.Header, text string) {
		header.Size = int64(len(text))
		if err := in.WriteHeader(&header); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(in, text); err != nil {
			t.Fatal(err)
		}
	}
	write(tar.Header{Name: programRecord, Mode: 0o600, Typeflag: tar.TypeReg}, about)
	for _, entry := range entries {
		write(entry, "")
	}
	if err := in.Close(); err != nil {
		t.Fatal(err)
	}
	if err := zip.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestOnlyAWholeCopyOfTheSameProgramIsTaken(t *testing.T) {
	p, i := listProgram(), &installation{folder: t.TempDir()}
	image := p.Parts[0].Image
	mine := `{"id":"list","version":"1","images":{"db":"` + image + `","app":"` + image + `"}}`
	good := programCopyOf(t, mine, tar.Header{Name: "db/", Typeflag: tar.TypeDir, Mode: 0o700}, tar.Header{Name: "files/a", Typeflag: tar.TypeReg})
	check := func(data []byte) error {
		return i.checkCopy(t.Context(), bytes.NewReader(data), filepath.Join(i.folder, "programs", "a", "list.tar.gz.new"), p)
	}
	if err := check(good); err != nil {
		t.Fatal(err)
	}
	for what, data := range map[string][]byte{
		"half a copy":          good[:len(good)/2],
		"one without its end":  good[:len(good)-6],
		"something else":       []byte("hello"),
		"another program":      programCopyOf(t, strings.Replace(mine, `"list"`, `"crm"`, 1)),
		"another version":      programCopyOf(t, strings.Replace(mine, "aaaa", "bbbb", 1)),
		"a volume of nobody":   programCopyOf(t, mine, tar.Header{Name: "other/a", Typeflag: tar.TypeReg}),
		"a path out of itself": programCopyOf(t, mine, tar.Header{Name: "../../etc/passwd", Typeflag: tar.TypeReg}),
	} {
		if check(data) == nil {
			t.Errorf("%s was taken", what)
		}
	}
}

func TestEntriesMoveWithTheirFolder(t *testing.T) {
	for _, test := range []struct{ name, was, is, want string }{
		{"data/", "data", "db", "db/"},
		{"data/base/1", "data", "db", "db/base/1"},
		{"db/base/1", "db", ".", "base/1"},
		{"db/", "db", ".", "./"},
	} {
		entry := &tar.Header{Name: test.name, Typeflag: tar.TypeReg}
		if strings.HasSuffix(test.name, "/") {
			entry.Typeflag = tar.TypeDir
		}
		if err := moveEntry(entry, test.was, test.is); err != nil || entry.Name != test.want {
			t.Errorf("%s: %q, %v", test.name, entry.Name, err)
		}
	}
	link := &tar.Header{Name: "data/b", Linkname: "data/a", Typeflag: tar.TypeLink}
	if err := moveEntry(link, "data", "db"); err != nil || link.Linkname != "db/a" {
		t.Errorf("a hard link points to %q, %v", link.Linkname, err)
	}
	for _, name := range []string{"database/x", "../data/x", "x"} {
		if moveEntry(&tar.Header{Name: name}, "data", "db") == nil {
			t.Errorf("%s was moved", name)
		}
	}
}

func TestProgramsAreRememberedAndOneThingHappensAtATime(t *testing.T) {
	folder := t.TempDir()
	first, err := openShelf(folder)
	if err != nil {
		t.Fatal(err)
	}
	if err := first.change("ana", "list", func(k *kept) bool {
		k.Program, k.State, k.Port = listProgram(), protocol.ProgramRunning, 8090
		return true
	}); err != nil {
		t.Fatal(err)
	}
	free, err := first.take("ana", "list")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.take("ana", "list"); err == nil {
		t.Error("two things happened to one program")
	}
	other, err := first.take("bob", "list")
	if err != nil {
		t.Error("another account had to wait")
	} else {
		other()
	}
	free()

	again, err := openShelf(folder)
	if err != nil {
		t.Fatal(err)
	}
	if k, there := again.get("ana", "list"); !there || k.Port != 8090 || k.Parts[1].Env["URL"] == "" {
		t.Errorf("after a restart: %+v", k)
	}
	if _, there := again.get("bob", "list"); there {
		t.Error("another account sees it")
	}
	if info, err := os.Stat(filepath.Join(folder, "programs.json")); err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("the recipes with their secrets are readable: %v %v", info.Mode(), err)
	}
}
