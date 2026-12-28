package integration

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/internal/keeper/protocol"
)

// site is a whole installation of its own, with a recovery service.
type site struct {
	t       *testing.T
	project string
	compose []string
	address string
	token   string
	images  map[string]string
}

func (s *site) docker(args ...string) string {
	s.t.Helper()
	out, err := s.try(args...)
	if err != nil {
		s.t.Fatalf("docker %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return out
}

func (s *site) try(args ...string) (string, error) {
	out, err := exec.CommandContext(s.t.Context(), "docker", args...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func (s *site) keeper(args ...string) (string, error) {
	return s.try(append(append([]string{"exec", s.project + "-keeper-1", "keeper"}, args...), "--user", s.project)...)
}

func (s *site) status() protocol.Status {
	s.t.Helper()
	var out protocol.Status
	text, err := s.keeper("status")
	if err == nil {
		err = json.Unmarshal([]byte(text), &out)
	}
	if err != nil {
		s.t.Fatal(err, text)
	}
	return out
}

func (s *site) call(method, path string, body any, want int) []byte {
	s.t.Helper()
	data, _ := json.Marshal(body)
	request, err := http.NewRequestWithContext(s.t.Context(), method, s.address+path, bytes.NewReader(data))
	if err != nil {
		s.t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-User-ID", s.project)
	if path == "/v1/session" {
		request.Header.Set("X-Kami-Session", "token")
	}
	if s.token != "" {
		request.Header.Set("Authorization", "Bearer "+s.token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		s.t.Fatal(err)
	}
	defer response.Body.Close()
	answer, _ := io.ReadAll(response.Body)
	if response.StatusCode != want {
		s.t.Fatalf("%s %s: %d %s", method, path, response.StatusCode, answer)
	}
	return answer
}

func (s *site) host() string {
	s.t.Helper()
	found := strings.Fields(s.docker("ps", "--all", "--quiet", "--filter", "label=io.kami.component=host", "--filter", "label=io.kami.deployment-id="+s.project))
	if len(found) != 1 {
		s.t.Fatalf("%d Hosts: %v", len(found), found)
	}
	return found[0]
}

// image makes a version out of an image, with the lines of a Dockerfile.
func (s *site) image(name, from, lines string) string {
	s.t.Helper()
	tag := s.project + ":" + name
	command := exec.CommandContext(s.t.Context(), "docker", "build", "--quiet", "--tag", tag, "-")
	command.Stdin = strings.NewReader("FROM " + from + "\n" + lines + "\n")
	if out, err := command.CombinedOutput(); err != nil {
		s.t.Fatalf("build %s: %v\n%s", name, err, out)
	}
	return tag
}

// newSite starts one. more is added to its Compose files.
func newSite(t *testing.T, more ...string) *site {
	t.Helper()
	s := &site{t: t, project: "kami-keeper-" + uuid.NewString()[:8], images: map[string]string{}}
	for _, role := range []string{"HOST", "CONTROLLER", "KEEPER"} {
		if os.Getenv("RUN_DOCKER_INTEGRATION") != "1" {
			t.Skip("set RUN_DOCKER_INTEGRATION=1 after make image image-controller image-keeper")
		}
		s.images[role] = cmp.Or(os.Getenv("HARNESS_TEST_"+role+"_IMAGE"), "ghcr.io/danduma/kami-"+strings.ToLower(role)+":latest")
	}
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	// Docker on a Mac sees only the home, so not the usual temporary folder.
	folder, err := os.MkdirTemp(root, ".keeper-test-")
	if err != nil {
		t.Fatal(err)
	}
	put := func(name, text string) string {
		path := filepath.Join(folder, name)
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	environment, err := os.ReadFile(filepath.Join(root, ".env.example"))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("KAMI_ENV_FILE", put("deployment.env", regexp.MustCompile(`(?m)^HOST_IMAGE=.*$`).ReplaceAllString(string(environment), "HOST_IMAGE="+s.images["HOST"])))
	t.Setenv("KAMI_CONFIG_FILE", filepath.Join(root, "configs/default.yaml"))
	// The Controller's image has a name of its own, because a switch gives it to another one.
	name := s.project + ":controller"
	if strings.HasPrefix(s.images["CONTROLLER"], "localhost:") {
		name = s.images["CONTROLLER"] // It comes from a registry of the test.
	} else {
		s.docker("tag", s.images["CONTROLLER"], name)
	}
	own := put("own.yaml", fmt.Sprintf("services:\n  controller:\n    image: %s\n    ports: !override [\"127.0.0.1::8080\"]\n  redis:\n    ports: !override []\n  keeper:\n    image: %s\n    ports: !override [\"127.0.0.1::8081\"]\n", name, s.images["KEEPER"])+strings.Join(more, ""))
	s.compose = []string{"compose", "--project-name", s.project, "--env-file", "/dev/null", "-f", filepath.Join(root, "compose.yaml"), "-f", filepath.Join(root, "compose.keeper.yaml"), "-f", own}
	t.Cleanup(func() {
		run := func(args ...string) string {
			out, _ := exec.Command("docker", args...).CombinedOutput()
			return string(out)
		}
		if t.Failed() {
			t.Log(run("logs", "--tail", "40", s.project+"-keeper-1"))
		}
		_ = run(append(s.compose, "down", "--timeout", "5")...) // It would start the Host again.
		for _, id := range strings.Fields(run("ps", "--all", "--quiet", "--filter", "label=io.kami.deployment-id="+s.project, "--filter", "volume=kami-"+s.project+"-data")) {
			_ = run("rm", "--force", id)
		}
		_ = run(append(s.compose, "down", "--volumes")...) // The Host had one of them.
		for _, id := range strings.Fields(run("ps", "--all", "--quiet", "--filter", "name="+s.project+"-keeper-")) {
			_ = run("rm", "--force", id)
		}
		_ = run("volume", "rm", "--force", "kami-"+s.project+"-data", s.project+"-keeper-go", s.project+"-keeper-cache", s.project+"-keeper-trial")
		for _, tag := range strings.Fields(run("images", "--format", "{{.Repository}}:{{.Tag}}")) {
			if strings.HasPrefix(tag, s.project+":") || tag == "kami-check:"+s.project || strings.HasPrefix(tag, "kami-version/") && strings.Contains(tag, ":"+s.project+"-") || strings.HasPrefix(tag, "kami-") && strings.HasSuffix(tag, "/host:"+s.project) || strings.HasPrefix(tag, "kami-") && strings.HasSuffix(tag, "/controller:"+s.project) {
				_ = run("rmi", tag)
			}
		}
		_ = os.RemoveAll(folder)
	})
	s.docker(append(s.compose, "up", "--detach", "--wait", "--quiet-pull")...)
	s.address = "http://" + s.docker(append(s.compose, "port", "controller", "8080")...)
	who := map[string]string{"userId": s.project, "password": "password of the fixture"}
	s.call("POST", "/v1/accounts", who, http.StatusCreated)
	var session struct{ Token string }
	if err := json.Unmarshal(s.call("POST", "/v1/session", who, http.StatusOK), &session); err != nil || session.Token == "" {
		t.Fatal("not signed in", err)
	}
	s.token = session.Token
	s.call("POST", "/v1/host/start", nil, http.StatusOK)
	return s
}

const ownersNote = "/root/harness/workspaces/note.txt"

// works checks what the owner has: an open Kami, their account and what they wrote.
func (s *site) works(version, note string) protocol.Status {
	s.t.Helper()
	status := s.status()
	if status.Running != version || status.Phase != "" {
		s.t.Fatalf("%s runs in phase %q instead of %s: %+v", status.Running, status.Phase, version, status.Events)
	}
	// A client that was open all the time only repeats its request.
	deadline := time.Now().Add(20 * time.Second)
	for {
		s.address = "http://" + s.docker(append(s.compose, "port", "controller", "8080")...)
		request, _ := http.NewRequestWithContext(s.t.Context(), "GET", s.address+"/v1/topics", nil)
		request.Header.Set("X-User-ID", s.project)
		request.Header.Set("Authorization", "Bearer "+s.token)
		response, err := http.DefaultClient.Do(request)
		if err == nil {
			answer, _ := io.ReadAll(response.Body)
			response.Body.Close()
			if response.StatusCode == http.StatusOK && bytes.Contains(answer, []byte("Travel")) {
				break
			}
			err = fmt.Errorf("%d %.300s", response.StatusCode, answer)
		}
		if time.Now().After(deadline) {
			s.t.Fatal("an open client is not connected again: ", err)
		}
		time.Sleep(500 * time.Millisecond)
	}
	if got := s.docker("exec", s.host(), "cat", ownersNote); got != note {
		s.t.Fatalf("the note is %q instead of %q", got, note)
	}
	return status
}

func (s *site) write(note string) {
	s.docker("exec", s.host(), "sh", "-c", "echo '"+note+"' > "+ownersNote)
}

func (s *site) add(id string, images ...string) {
	s.t.Helper()
	if out, err := s.keeper(append([]string{"add", "--version", id}, images...)...); err != nil {
		s.t.Fatal(err, out)
	}
}

func TestDockerKamiIsChangedAndComesBack(t *testing.T) {
	s := newSite(t)
	step := func(name string) func() {
		started := time.Now()
		return func() { t.Logf("%s: %s", name, time.Since(started).Round(time.Second)) }
	}
	s.write("first")
	s.works("factory", "first")
	factory := s.host()

	// The Host reaches its own door, and cannot change what is in it.
	ask := `curl -sS -o /dev/null -w '%{http_code}' --unix-socket /root/harness/.dsh/keeper/keeper.sock -H "Authorization: Bearer $(cat /root/harness/.dsh/keeper/token)" http://keeper/v1/status`
	for range 20 {
		if out, _ := s.try("exec", factory, "sh", "-c", ask); out == "200" {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if out := s.docker("exec", factory, "sh", "-c", ask+"; touch /root/harness/.dsh/keeper/x 2>/dev/null && echo written; true"); out != "200" {
		t.Fatalf("the door says %q", out)
	}

	s.add("good", "--host", s.image("good", s.images["HOST"], "RUN echo good > /version"))
	s.add("ends", "--host", s.image("ends", s.images["HOST"], `ENTRYPOINT ["/bin/false"]`))
	// It leaves settings that nobody can read, and ends.
	s.add("spoils", "--host", s.image("spoils", s.images["HOST"], `ENTRYPOINT ["/bin/sh","-c","echo broken > /root/harness/.dsh/storages/account.json; echo gone > `+ownersNote+`; exit 1"]`))
	s.add("both", "--host", s.image("both", s.images["HOST"], "RUN echo both > /version"), "--controller", s.image("bad-controller", s.images["CONTROLLER"], `ENTRYPOINT ["/bin/false"]`))
	s.add("shared", "--controller", s.image("good-controller", s.images["CONTROLLER"], "LABEL changed=yes"))

	done := step("a good version")
	if out, err := s.keeper("install", "--version", "good"); err != nil {
		t.Fatal(err, out)
	}
	done()
	if status := s.works("good", "first"); status.Waiting == nil || s.docker("exec", s.host(), "cat", "/version") != "good" {
		t.Fatalf("%+v", status)
	}
	s.write("second")
	done = step("back again")
	if out, err := s.keeper("back"); err != nil {
		t.Fatal(err, out)
	}
	done()
	s.works("factory", "second") // What was written since is still there.

	for _, broken := range []string{"ends", "spoils", "both"} {
		done = step("the broken version " + broken)
		if out, err := s.keeper("install", "--version", broken); err == nil {
			t.Fatalf("%s was installed: %s", broken, out)
		}
		done()
		s.works("factory", "second")
	}

	done = step("a changed Controller, kept")
	if out, err := s.keeper("install", "--version", "shared"); err != nil {
		t.Fatal(err, out)
	}
	if out, err := s.keeper("keep", "--version", "shared"); err != nil {
		t.Fatal(err, out)
	}
	done()
	s.works("shared", "second")
	// Compose must go on with the owner's Controller and not bring the old one back.
	s.docker(append(s.compose, "up", "--detach", "--wait")...)
	s.works("shared", "second")
	if got := s.docker("inspect", "--format", `{{index .Config.Labels "changed"}}`, s.project+"-controller-1"); got != "yes" {
		t.Fatal("Compose replaced the changed Controller")
	}

	// The service is killed while it switches, once in each phase that it can be seen in.
	for _, phase := range []string{"stopping", "copying", "starting"} {
		done = step("killed while " + phase)
		if _, err := s.try("exec", "--detach", s.project+"-keeper-1", "keeper", "install", "--version", "good", "--user", s.project); err != nil {
			t.Fatal(err)
		}
		seen := ""
		for range 200 {
			if seen = s.status().Phase; seen == phase {
				break
			}
			time.Sleep(50 * time.Millisecond)
		}
		s.docker("kill", s.project+"-keeper-1")
		s.docker("start", s.project+"-keeper-1")
		if seen != phase {
			t.Fatalf("saw the phase %q and not %s", seen, phase)
		}
		deadline := time.Now().Add(time.Minute)
		for {
			out, err := s.keeper("status")
			if err == nil && !strings.Contains(out, `"phase"`) {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("it does not end what was interrupted", out)
			}
			time.Sleep(300 * time.Millisecond)
		}
		done()
		s.works("shared", "second")
	}
}

// eventually waits for what the recovery service does by itself.
func (s *site) eventually(what string, done func() bool) {
	s.t.Helper()
	started := time.Now()
	for !done() {
		if time.Since(started) > 2*time.Minute {
			s.t.Fatalf("not after two minutes: %s\n%s", what, s.docker("logs", "--tail", "40", s.project+"-keeper-1"))
		}
		time.Sleep(time.Second)
	}
	s.t.Logf("%s: %s", what, time.Since(started).Round(time.Second))
}

func (s *site) running() bool {
	return s.docker("inspect", "--format", "{{.State.Running}}", s.host()) == "true"
}

func TestDockerAKeptKamiThatBreaksGivesWay(t *testing.T) {
	s := newSite(t)
	s.write("first")
	// Each of them works until its file is there.
	for _, id := range []string{"older", "newer"} {
		s.add(id, "--host", s.image(id, s.images["HOST"], `ENTRYPOINT ["/bin/sh","-c","[ -e /root/harness/workspaces/break-`+id+` ] && exit 1; exec /kami/launcher \"$@\"","host"]`))
		if out, err := s.keeper("install", "--version", id); err != nil {
			t.Fatal(err, out)
		}
		if out, err := s.keeper("keep", "--version", id); err != nil {
			t.Fatal(err, out)
		}
	}
	crash := func() { s.docker("exec", s.host(), "pkill", "-9", "-x", "host") }

	crash()
	s.eventually("started again after one crash", s.running)
	s.works("newer", "first")

	for _, step := range []struct{ breaks, then string }{{"newer", "older"}, {"older", "factory"}} {
		s.docker("exec", s.host(), "touch", "/root/harness/workspaces/break-"+step.breaks)
		s.write(step.breaks)
		crash()
		s.eventually(step.breaks+" gives way to "+step.then, func() bool { status := s.status(); return status.Running == step.then && status.Phase == "" })
		status := s.works(step.then, step.breaks)
		if last := status.Events[len(status.Events)-1]; last.Kind != "returned" || last.Version != step.breaks || !strings.Contains(last.Reason, "ended 3 times") || status.Kept != step.then {
			t.Fatalf("%+v", status)
		}
		_, err := s.try("exec", s.host(), "test", "-e", "/root/harness/.dsh/storages/safe-start")
		if safe := err == nil; safe != (step.then == "factory") {
			t.Fatalf("%s: started without additions: %t", step.then, safe)
		}
	}
	// The owner's app can say so, and end it.
	var view struct {
		Resting bool `json:"resting"`
	}
	if err := json.Unmarshal(s.call("GET", "/v1/settings/plugins", nil, http.StatusOK), &view); err != nil || !view.Resting {
		t.Fatal("the app does not say that plugins rest", err)
	}
	if err := json.Unmarshal(s.call("POST", "/v1/settings/plugins/resume", nil, http.StatusOK), &struct{}{}); err != nil {
		t.Fatal(err)
	}
	// They heard about it.
	s.eventually("in the list of what Kami did", func() bool {
		return strings.Count(string(s.call("GET", "/v1/activity", nil, http.StatusOK)), "Went back to the Kami before") == 2
	})

	s.docker("stop", s.host())
	time.Sleep(40 * time.Second) // Two looks of the service.
	if s.running() || s.status().Running != "factory" {
		t.Fatal("a Host that the owner stopped was started")
	}
}

// recover runs the script of the installation, as its owner would.
func (s *site) recover(arguments ...string) (string, error) {
	command := exec.CommandContext(s.t.Context(), "../../scripts/recover.sh", arguments...)
	var files []string
	for i, argument := range s.compose {
		if argument == "-f" {
			files = append(files, s.compose[i+1])
		}
	}
	command.Env = append(os.Environ(), "COMPOSE_PROJECT_NAME="+s.project, "COMPOSE_FILE="+strings.Join(files, ":"))
	out, err := command.CombinedOutput()
	return string(out), err
}

func TestDockerRecoveryWithoutKami(t *testing.T) {
	s := newSite(t)
	s.write("first")
	for _, id := range []string{"older", "newer"} {
		s.add(id, "--title", "Title of "+id, "--host", s.image(id, s.images["HOST"], "RUN echo "+id+" > /version"), "--controller", s.image(id+"-controller", s.images["CONTROLLER"], "LABEL changed="+id))
		for _, action := range []string{"install", "keep"} {
			if out, err := s.keeper(action, "--version", id); err != nil {
				t.Fatal(err, out)
			}
		}
	}
	s.works("newer", "first")
	s.write("second")

	// The page of the real service, in a browser that has the code.
	code, err := s.try("exec", s.project+"-keeper-1", "keeper", "code")
	if err != nil {
		t.Fatal(err, code)
	}
	address := "http://" + s.docker(append(s.compose, "port", "keeper", "8081")...)
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var cookies []*http.Cookie
	press := func(path string, form url.Values) string {
		t.Helper()
		method := http.MethodPost
		if form == nil {
			method = http.MethodGet
		}
		request, _ := http.NewRequestWithContext(t.Context(), method, address+path, strings.NewReader(form.Encode()))
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		request.Header.Set("Origin", address)
		for _, cookie := range cookies {
			request.AddCookie(cookie)
		}
		response, err := browser.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if found := response.Cookies(); len(found) > 0 {
			cookies = found
		}
		if where := response.Header.Get("Location"); method == http.MethodPost && where != "/" {
			t.Fatalf("%s: %d to %q", path, response.StatusCode, where)
		}
		page, _ := io.ReadAll(response.Body)
		return string(page)
	}
	press("/open", url.Values{"code": {strings.Trim(code, "\"\n")}})
	page := press("/", nil)
	copies := regexp.MustCompile(`name="name" value="([0-9.-]+)"`).FindAllStringSubmatch(page, -1)
	if len(copies) != 2 || !strings.Contains(page, "Title of older") {
		t.Fatalf("%d copies: %s", len(copies), page)
	}
	settled := func() bool { status := s.status(); return status.Phase == "" && status.Waiting == nil }
	press("/do", url.Values{"account": {s.project}, "action": {"restore"}, "name": {copies[0][1]}})
	s.eventually("older data is back", settled)
	s.works("newer", "first")
	copies = regexp.MustCompile(`name="name" value="([0-9.-]+)"`).FindAllStringSubmatch(press("/", nil), -1)
	press("/do", url.Values{"account": {s.project}, "action": {"restore"}, "name": {copies[0][1]}})
	s.eventually("the data of now is back", settled)
	s.works("newer", "second")

	// The service is gone, and only the script is left.
	s.docker("rm", "--force", s.project+"-keeper-1")
	for _, step := range []struct{ option, version, label string }{{"--last-working", "older", "older"}, {"--factory", "factory", ""}} {
		if out, err := s.recover(step.option, "--yes"); err != nil {
			t.Fatal(err, out)
		}
		s.eventually("the service knows of "+step.version, func() bool { out, err := s.keeper("status"); return err == nil && strings.Contains(out, "recover.sh") })
		s.works(step.version, "second")
		if got := s.docker("inspect", "--format", `{{index .Config.Labels "changed"}}`, s.project+"-controller-1"); got != step.label {
			t.Fatalf("the Controller is that of %q", got)
		}
		version, _ := s.try("exec", s.host(), "cat", "/version")
		if step.label != "" && version != step.label {
			t.Fatalf("the Host is that of %q", version)
		}
		if _, err := s.try("exec", s.host(), "test", "-e", "/root/harness/.dsh/storages/safe-start"); (err == nil) != (step.version == "factory") {
			t.Fatal("added plugins: ", err)
		}
	}
}

func TestDockerTwoAccountsAndAnUpdateByHand(t *testing.T) {
	s := newSite(t)
	other := s.project + "-b"
	mine := s.token
	s.token = ""
	var session struct{ Token string }
	if err := json.Unmarshal(s.call("POST", "/v1/accounts", map[string]string{"userId": other, "password": "password of the fixture"}, http.StatusCreated), &session); err != nil {
		t.Fatal(err)
	}
	s.docker("exec", s.project+"-controller-1", "controller", "host", "start", "--user", other, "--env-file", "/config/deployment.env", "--config", "/runtime.yaml")
	second := strings.Fields(s.docker("ps", "--quiet", "--filter", "label=io.kami.deployment-id="+other))
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "--force", second[0]).Run()
		_ = exec.Command("docker", "volume", "rm", "kami-"+other+"-data").Run()
	})
	s.token = mine

	// Each Host has a door of its own, and the token of one does not open the other's.
	s.eventually("both doors are open", func() bool {
		for _, host := range []string{s.host(), second[0]} {
			if _, err := s.try("exec", host, "test", "-S", "/root/harness/.dsh/keeper/keeper.sock"); err != nil {
				return false
			}
		}
		return true
	})
	seen := s.docker("exec", second[0], "ls", "-A", "/root/harness/.dsh/keeper")
	if strings.Join(strings.Fields(seen), " ") != "keeper.sock token" {
		t.Fatalf("a Host sees %q", seen)
	}
	token := s.docker("exec", s.host(), "cat", "/root/harness/.dsh/keeper/token")
	if out := s.docker("exec", second[0], "curl", "-sS", "-o", "/dev/null", "-w", "%{http_code}", "--unix-socket", "/root/harness/.dsh/keeper/keeper.sock", "-H", "Authorization: Bearer "+token, "http://keeper/v1/status"); out != "401" {
		t.Fatal("the token of another account opens the door: ", out)
	}

	// The Controller serves both, so only the owner may change it.
	s.add("shared", "--controller", s.image("good-controller", s.images["CONTROLLER"], "LABEL changed=yes"))
	if out, err := s.keeper("install", "--version", "shared"); err == nil || !strings.Contains(out, "owner of the installation") {
		t.Fatal("anybody can change the Controller", out)
	}
	if out, err := s.keeper("owner"); err != nil {
		t.Fatal(err, out)
	}
	s.write("first")
	for _, action := range []string{"install", "keep"} {
		if out, err := s.keeper(action, "--version", "shared"); err != nil {
			t.Fatal(err, out)
		}
	}
	s.works("shared", "first")
	if out := s.docker("inspect", "--format", "{{.State.Running}}", second[0]); out != "true" {
		t.Fatal("the other account's Host does not run")
	}

	// Somebody puts a newer release in place, as before there was this service.
	newer := s.image("newer-controller", s.images["CONTROLLER"], "LABEL changed=release")
	s.docker("tag", newer, s.project+":controller")
	id := s.docker("inspect", "--format", "{{.Id}}", newer)
	s.eventually("the new release is known", func() bool {
		return s.docker("inspect", "--format", "{{.Id}}", "kami-factory/controller:"+s.project) == id
	})
	s.docker(append(s.compose, "up", "--detach", "--wait")...)
	if got := s.docker("inspect", "--format", `{{index .Config.Labels "changed"}}`, s.project+"-controller-1"); got != "release" {
		t.Fatal("the update did not reach the Controller", got)
	}
	s.works("shared", "first")
}

func TestDockerNothingIsSwitchedWithoutRoomForACopy(t *testing.T) {
	s := newSite(t, "volumes:\n  keeper-data:\n    driver_opts:\n      type: tmpfs\n      device: tmpfs\n      o: size=200m\n")
	s.write("first")
	s.add("good", "--host", s.image("good", s.images["HOST"], "RUN echo good > /version"))
	before := s.host()
	out, err := s.keeper("install", "--version", "good")
	if err == nil || !strings.Contains(out, "no room for a copy") {
		t.Fatal("no word about the room", out)
	}
	t.Log(out)
	if s.works("factory", "first"); s.host() != before || !s.running() {
		t.Fatal("the Host was touched")
	}
}
