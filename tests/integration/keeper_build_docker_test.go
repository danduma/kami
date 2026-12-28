package integration

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kami/internal/keeper/protocol"
)

// door asks what only the owner's Host can ask.
func (s *site) door(more string) string {
	s.t.Helper()
	return s.docker("exec", s.host(), "sh", "-c", `cd /tmp && curl -sS --fail-with-body --unix-socket /root/harness/.dsh/keeper/keeper.sock -H "Authorization: Bearer $(cat /root/harness/.dsh/keeper/token)" `+more)
}

// send gives the recovery service a folder as the source of a version.
func (s *site) send(version, folder, more string) {
	s.t.Helper()
	archive := folder + ".tar"
	command := exec.CommandContext(s.t.Context(), "tar", "--no-xattrs", "-cf", archive, "-C", folder, ".")
	command.Env = append(os.Environ(), "COPYFILE_DISABLE=1")
	if out, err := command.CombinedOutput(); err != nil {
		s.t.Fatal(err, string(out))
	}
	s.docker("cp", archive, s.host()+":/tmp/changed.tar")
	s.door(`-T changed.tar -X POST "http://keeper/v1/build?title=A+change&version=` + version + more + `"`)
}

// built waits until a version is done, and tells which steps were seen.
func (s *site) built(version string, limit time.Duration) (protocol.Build, []string) {
	s.t.Helper()
	var seen []string
	deadline := time.Now().Add(limit)
	started := time.Now()
	for time.Now().Before(deadline) {
		build := s.status().Build
		if build == nil || build.Version != version {
			s.t.Fatalf("the service makes %+v", build)
		}
		if len(seen) == 0 || seen[len(seen)-1] != build.State {
			seen = append(seen, build.State)
			s.t.Logf("%s after %s", build.State, time.Since(started).Round(time.Second))
		}
		switch build.State {
		case protocol.BuildReady, protocol.BuildFound, protocol.BuildFailed:
			return *build, seen
		}
		time.Sleep(time.Second)
	}
	s.t.Fatalf("%s is not done after %s: %v", version, limit, seen)
	return protocol.Build{}, nil
}

// TestDockerAChangeIsCheckedBuiltAndTried takes the way of a real change: its source goes in,
// and a version comes out that can be installed. It needs up to half an hour, because
// everything that the checks download is missing at first.
func TestDockerAChangeIsCheckedBuiltAndTried(t *testing.T) {
	s := newSite(t)
	s.write("first")
	s.eventually("the Host has its door", func() bool {
		_, err := s.try("exec", s.host(), "test", "-s", "/root/harness/.dsh/keeper/token")
		return err == nil
	})
	base, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	folder, err := os.MkdirTemp(base, ".keeper-test-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(folder) })
	source := filepath.Join(folder, "source")
	if err := os.Mkdir(source, 0o755); err != nil {
		t.Fatal(err)
	}
	s.door("-o source.tar http://keeper/v1/source")
	s.docker("cp", s.host()+":/tmp/source.tar", filepath.Join(folder, "source.tar"))
	if out, err := exec.CommandContext(t.Context(), "tar", "-xf", filepath.Join(folder, "source.tar"), "-C", source).CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	put := func(name, text string) {
		if err := os.WriteFile(filepath.Join(source, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put("internal/clientlocale/changed_test.go", "package clientlocale\n\nimport \"testing\"\n\nfunc TestBrokenOnPurpose(t *testing.T) { t.Fatal(\"on purpose\") }\n")
	put("internal/clientlocale/changed.go", "package clientlocale\n\n// Changed is what the owner wanted.\nconst Changed = true\n")
	running := s.host()

	// The owner stops it while the checks run, and nothing is left of it.
	s.send("stopped", source, "")
	s.eventually("the checks run", func() bool {
		out, _ := s.try("inspect", "--format", "{{.State.Running}}", s.project+"-keeper-check")
		return out == "true"
	})
	s.door("-X POST http://keeper/v1/build/stop")
	if build, _ := s.built("stopped", 10*time.Second); build.State != protocol.BuildFailed || !strings.Contains(build.Error, "stopped") {
		t.Fatalf("%+v", build)
	}
	if _, err := s.try("inspect", s.project+"-keeper-check"); err == nil {
		t.Fatal("the checks were left behind")
	}

	// Only the failure that the change brings is reported.
	s.send("change", source, "")
	build, _ := s.built("change", 25*time.Minute)
	if build.State != protocol.BuildFound || len(build.Failures) != 1 || strings.Join(build.Failures[0].Tests, " ") != "kami/internal/clientlocale TestBrokenOnPurpose" || build.Controller {
		t.Fatalf("%+v", build)
	}
	if len(s.status().Versions) != 1 {
		t.Fatalf("there is a version already: %+v", s.status().Versions)
	}

	// The owner wants it anyway. The checks are not run again, and Kami goes on all the time.
	s.send("change", source, "&anyway=1")
	build, seen := s.built("change", 15*time.Minute)
	if build.State != protocol.BuildReady || build.OneWay || len(build.Failures) != 1 {
		t.Fatalf("%v %+v", seen, build)
	}
	if s.host() != running {
		t.Fatal("the Host was replaced by a trial")
	}
	s.works("factory", "first")
	for _, name := range []string{"-keeper-trial", "-keeper-release", "-keeper-check"} {
		if _, err := s.try("inspect", s.project+name); err == nil {
			t.Fatal("left behind:", name)
		}
	}
	if out := s.docker("volume", "ls", "--quiet", "--filter", "name="+s.project+"-keeper-trial"); out != "" {
		t.Fatal("left behind:", out)
	}

	s.door(`-H 'Content-Type: application/json' -d '{"version":"change"}' http://keeper/v1/install`)
	s.eventually("the change runs", func() bool { status := s.status(); return status.Running == "change" && status.Phase == "" })
	status := s.works("change", "first")
	if status.Waiting == nil {
		t.Fatal("it does not wait for the owner")
	}
	if out := s.docker("exec", s.host(), "cat", "/kami/source/internal/clientlocale/changed.go"); !strings.Contains(out, "Changed = true") {
		t.Fatal("it is not the changed Kami: ", out)
	}
	if data, _ := json.Marshal(status.Versions); !strings.Contains(string(data), `"title":"A change"`) {
		t.Fatal(string(data))
	}
}
