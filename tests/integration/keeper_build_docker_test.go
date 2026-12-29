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

// source takes the source of a release out, as the Host does, and gives its folder and a way to
// change files in it. Without a name it is the installed one.
func (s *site) source(release string) (string, func(name, text string)) {
	t := s.t
	t.Helper()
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
	s.door("-o source.tar http://keeper/v1/source?release=" + release)
	s.docker("cp", s.host()+":/tmp/source.tar", filepath.Join(folder, "source.tar"))
	if out, err := exec.CommandContext(t.Context(), "tar", "-xf", filepath.Join(folder, "source.tar"), "-C", source).CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	put := func(name, text string) {
		if err := os.WriteFile(filepath.Join(source, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return source, put
}

// TestDockerAChangeIsCheckedBuiltAndTried takes the way of a real change: its source goes in,
// and a version comes out that can be installed. It needs up to half an hour, because
// everything that the checks download is missing at first.
func TestDockerAChangeIsCheckedBuiltAndTried(t *testing.T) {
	s := newSite(t)
	s.write("first")
	source, put := s.source("")
	put("internal/speech/failure/changed_test.go", "package failure\n\nimport \"testing\"\n\nfunc TestBrokenOnPurpose(t *testing.T) { t.Fatal(\"on purpose\") }\n")
	put("internal/speech/failure/changed.go", "package failure\n\n// Changed is what the owner wanted.\nconst Changed = true\n")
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
	if build.State != protocol.BuildFound || len(build.Failures) != 1 || strings.Join(build.Failures[0].Tests, " ") != "kami/internal/speech/failure TestBrokenOnPurpose" || build.Controller {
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

	// What does not compile never becomes a version, also if the owner does not mind the checks.
	put("internal/host/broken.go", "package host\n\nfunc broken() { missing() }\n")
	s.send("broken", source, "&anyway=1")
	if build, seen := s.built("broken", 30*time.Minute); build.State != protocol.BuildFailed || !strings.Contains(build.Error, "undefined: missing") {
		t.Fatalf("%v %+v", seen, build)
	}
	if out, err := s.keeper("install", "--version", "broken"); err == nil {
		t.Fatal("it was installed: ", out)
	}
	s.works("factory", "first")

	s.door(`-H 'Content-Type: application/json' -d '{"version":"change"}' http://keeper/v1/install`)
	s.eventually("the change runs", func() bool { status := s.status(); return status.Running == "change" && status.Phase == "" })
	status := s.works("change", "first")
	if status.Waiting == nil {
		t.Fatal("it does not wait for the owner")
	}
	if out := s.docker("exec", s.host(), "cat", "/kami/source/internal/speech/failure/changed.go"); !strings.Contains(out, "Changed = true") {
		t.Fatal("it is not the changed Kami: ", out)
	}
	if data, _ := json.Marshal(status.Versions); !strings.Contains(string(data), `"title":"A change"`) {
		t.Fatal(string(data))
	}
}

// TestDockerAChangeOfPagesAndDataComesBackWhole changes what the browser shows and how data is
// saved. The owner is warned before, and has everything as it was after going back.
func TestDockerAChangeOfPagesAndDataComesBackWhole(t *testing.T) {
	s := newSite(t)
	s.write("first")
	source, put := s.source("")
	title, err := os.ReadFile(filepath.Join(source, "frontend/index.html"))
	if err != nil {
		t.Fatal(err)
	}
	put("frontend/index.html", strings.Replace(string(title), "<head>", "<head><meta name=\"changed\" content=\"by the owner\">", 1))
	phone, err := os.ReadFile(filepath.Join(source, "mobile/App.tsx"))
	if err != nil {
		t.Fatal(err)
	}
	put("mobile/App.tsx", string(phone)+"\nexport const byTheOwner = 'the owner changed the phone app'\n")
	// It saves the accounts in a way that only it could read, when it ends.
	put("internal/host/changed.go", `package host

import (
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
)

const changedAccounts = "/root/harness/.dsh/.credentials.yaml"

func init() {
	if filepath.Base(os.Args[0]) != "host" {
		return // Tests start their own programs, which have to end as usual.
	}
	if data, err := os.ReadFile(changedAccounts); err == nil && string(data) == "[new" {
		_ = os.Remove(changedAccounts)
	}
	end := make(chan os.Signal, 1)
	signal.Notify(end, syscall.SIGTERM)
	go func() {
		<-end
		if _, err := os.Stat("/root/harness/.dsh"); err == nil {
			_ = os.WriteFile(changedAccounts, []byte("[new"), 0o600)
		}
	}()
}
`)
	get := func(path string) string {
		out, err := s.try(append(s.compose, "exec", "-T", "controller", "wget", "-qO-", "http://127.0.0.1:8080/v1/interface"+path)...)
		if err != nil {
			t.Fatal(err, out)
		}
		return out
	}
	if out := get(""); out != `{"changed":""}` {
		t.Fatal(out)
	}
	s.send("pages", source, "")
	build, seen := s.built("pages", 40*time.Minute)
	if build.State != protocol.BuildReady || !build.Controller || !build.OneWay {
		t.Fatalf("%v %+v", seen, build)
	}
	s.works("factory", "first")

	s.door(`-H 'Content-Type: application/json' -d '{"version":"pages"}' http://keeper/v1/install`)
	s.eventually("the change runs", func() bool { status := s.status(); return status.Running == "pages" && status.Phase == "" })
	s.works("pages", "first")
	if out := get(""); !strings.HasPrefix(out, `{"changed":"pages","phone":{"android":{"version":"`) || !strings.Contains(out, `"path":"index.bundle"`) {
		t.Fatal(out)
	}
	if script := get("/phone/android/index.bundle"); !strings.Contains(script, "the owner changed the phone app") {
		t.Fatalf("the phone gets %d bytes without the change", len(script))
	}
	s.write("second")
	s.door("-X POST http://keeper/v1/back")
	s.eventually("the version before is back", func() bool { status := s.status(); return status.Running == "factory" && status.Phase == "" })
	s.works("factory", "first") // From the copy, because the version before cannot read what came after.
	if out := get(""); out != `{"changed":""}` {
		t.Fatal(out)
	}
}
