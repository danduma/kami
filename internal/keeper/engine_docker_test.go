package keeper

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/google/uuid"
)

func docker(t *testing.T, input string, args ...string) string {
	t.Helper()
	command := exec.Command("docker", args...)
	command.Stdin = strings.NewReader(input)
	out, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("docker %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

func realEngine(t *testing.T) *Engine {
	t.Helper()
	if os.Getenv("RUN_DOCKER_INTEGRATION") != "1" {
		t.Skip("set RUN_DOCKER_INTEGRATION=1; requires redis:8-alpine")
	}
	if os.Getenv("DOCKER_HOST") == "" { // Docker on a Mac has its socket in the home.
		t.Setenv("DOCKER_HOST", docker(t, "", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"))
	}
	engine, err := OpenEngine()
	if err != nil {
		t.Fatal(err)
	}
	return engine
}

// Whatever the owner's installation set for a container has to be the same in the next
// version, and whatever came from the old image has to come from the new one.
func TestDockerAContainerIsCreatedAgainFromAnotherImage(t *testing.T) {
	engine, id := realEngine(t), "kami-keeper-test-"+uuid.NewString()[:8]
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	for _, version := range []string{"one", "two"} {
		docker(t, "FROM redis:8-alpine\nENV VERSION="+version+" SAME=image\nLABEL version="+version+" kept=image\nVOLUME /data\nWORKDIR /"+version+"\nENTRYPOINT []\nCMD [\"sleep\",\"30"+map[string]string{"one": "1", "two": "2"}[version]+"\"]\n",
			"build", "--quiet", "--tag", id+":"+version, "-")
	}
	docker(t, "", "network", "create", id+"-a")
	docker(t, "", "network", "create", id+"-b")
	docker(t, "", "volume", "create", id)
	t.Cleanup(func() {
		// The volume that the image asks for has a name since the container was created again.
		mounts, _ := exec.Command("docker", "inspect", "--format", `{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}`, id).Output()
		_ = exec.Command("docker", "rm", "--force", "--volumes", id).Run()
		for _, volume := range strings.Fields(string(mounts)) {
			if volume != id {
				_ = exec.Command("docker", "volume", "rm", volume).Run()
			}
		}
		for _, args := range [][]string{{"network", "rm", id + "-a", id + "-b"}, {"volume", "rm", id}, {"image", "rm", id + ":one", id + ":two"}} {
			if out, err := exec.Command("docker", args...).CombinedOutput(); err != nil {
				t.Errorf("%v: %s", args, out)
			}
		}
	})
	docker(t, "", "create", "--name", id, "--init", "--publish", "127.0.0.1::8080", "--memory", "64m", "--pids-limit", "50", "--cpus", "0.5", "--shm-size", "16m",
		"--env", "TOKEN=own secret", "--env", "SAME=own", "--label", "io.kami.run-id=run", "--label", "version=own",
		"--mount", "type=volume,source="+id+",target=/kept", "--network", id+"-a", "--network-alias", "service", "--add-host", "host.docker.internal:host-gateway", id+":one")
	docker(t, "", "network", "connect", "--alias", "other", id+"-b", id)
	docker(t, "", "start", id)
	docker(t, "", "exec", id, "sh", "-c", "echo kept > /kept/file; echo kept > /data/file; echo gone > /layer")

	before, err := engine.container(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	recipe, err := engine.recipe(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	// It is read again from the disk after a crash.
	saved, err := json.Marshal(recipe)
	if err != nil || json.Unmarshal(saved, &recipe) != nil {
		t.Fatal(err)
	}
	for range 2 { // The second time stands for a start after an interruption.
		if err := engine.create(ctx, recipe, id+":two", nil); err != nil {
			t.Fatal(err)
		}
	}
	after, err := engine.container(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if before["Id"] == after["Id"] {
		t.Fatal("the container is the same one")
	}
	if got := docker(t, "", "exec", id, "sh", "-c", `echo "$VERSION|$SAME|$TOKEN|$(pwd)|$(cat /kept/file /data/file | tr '\n' ' ')|$(ls /layer 2>/dev/null)|$(tr '\0' ' ' < /proc/$(pgrep -o sleep)/cmdline)"`); got != "two|own|own secret|/two|kept kept ||sleep 302" {
		t.Errorf("inside: %q", got)
	}
	limits := func(c object) []any {
		host := c["HostConfig"].(object)
		return []any{host["Memory"], host["NanoCpus"], host["PidsLimit"], host["ShmSize"], host["Init"], host["ExtraHosts"], host["RestartPolicy"]}
	}
	if !reflect.DeepEqual(limits(before), limits(after)) {
		t.Errorf("limits %v became %v", limits(before), limits(after))
	}
	port := func(c object) any { return c["NetworkSettings"].(object)["Ports"] }
	if !reflect.DeepEqual(port(before), port(after)) {
		t.Errorf("ports %v became %v", port(before), port(after))
	}
	labels := after["Config"].(object)["Labels"].(object)
	if labels["io.kami.run-id"] != "run" || labels["version"] != "own" || labels["kept"] != "image" {
		t.Errorf("labels: %v", labels)
	}
	for network, alias := range map[string]string{"-a": "service", "-b": "other"} {
		if got := docker(t, "", "run", "--rm", "--network", id+network, "--entrypoint", "getent", "redis:8-alpine", "hosts", alias); got == "" {
			t.Errorf("the name %s is gone in network %s", alias, network)
		}
	}

	// A port that was taken in the meantime must not keep Kami from starting.
	number := docker(t, "", "port", id, "8080/tcp")
	number = number[strings.LastIndex(number, ":")+1:]
	docker(t, "", "stop", "--time", "0", id)
	docker(t, "", "run", "--detach", "--name", id+"-thief", "--publish", "127.0.0.1:"+number+":8080", id+":one")
	defer func() { _ = exec.Command("docker", "rm", "--force", "--volumes", id+"-thief").Run() }()
	if err := engine.create(ctx, recipe, id+":one", nil); err != nil {
		t.Fatal(err)
	}
	if now := docker(t, "", "port", id, "8080/tcp"); now == "" || strings.HasSuffix(now, ":"+number) {
		t.Errorf("the port is %q", now)
	}
}

func TestDockerASignInPageIsLookedAt(t *testing.T) {
	engine, id := realEngine(t), "kami-keeper-page-"+uuid.NewString()[:8]
	image := os.Getenv("HARNESS_TEST_HOST_IMAGE")
	if image == "" {
		image = "ghcr.io/kamiagent/kami-host:latest"
	}
	docker(t, "", "network", "create", id)
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "--force", id).Run()
		_ = exec.Command("docker", "network", "rm", id).Run()
	})
	docker(t, "", "run", "--detach", "--name", id, "--network", id, "--entrypoint", "sh", image, "-c", `mkdir /pages && cd /pages
echo '<div id=root></div><script>root.innerHTML = "<input type=\"password\">"</script>' > good.html
echo '<div id=root></div>' > blank.html
echo '<input type="password"><script>missing.value = 1</script>' > broken.html
exec python3 -m http.server 8080`)
	time.Sleep(time.Second)
	container, err := engine.container(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	network, address := addressOf(container)
	if network != id || address == "" {
		t.Fatal(network, address)
	}
	for page, want := range map[string]string{"good": "", "blank": "does not show", "broken": "missing is not defined", "gone": "does not show"} {
		err := engine.opens(t.Context(), id+"-browser", image, network, "http://"+address+":8080/"+page+".html", `type="password"`)
		if (err == nil) != (want == "") || err != nil && !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", page, err)
		}
	}
}

// A pipe that nobody writes to is as silent as a shared folder while macOS waits for an answer.
func TestDockerASharedFolderThatHangsIsNoticed(t *testing.T) {
	engine := realEngine(t)
	folder, err := filepath.Abs("../../work/tmp") // Docker on a Mac may not have the system's own temporary folder.
	if err == nil {
		err = os.MkdirAll(folder, 0o755)
	}
	if err == nil {
		folder, err = os.MkdirTemp(folder, "keeper-shared-")
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(folder) })
	file, pipe := filepath.Join(folder, "settings"), filepath.Join(folder, "silent")
	if err := errors.Join(os.WriteFile(file, []byte("KEY=secret"), 0o600), syscall.Mkfifo(pipe, 0o600)); err != nil {
		t.Fatal(err)
	}
	i := &installation{engine: engine, project: "kami-keeper-test-" + uuid.NewString()[:8], image: "redis:8-alpine"}
	using := func(paths ...string) []Recipe {
		var binds []any
		for _, path := range paths {
			binds = append(binds, path+":/x:ro")
		}
		return []Recipe{{Create: object{"HostConfig": object{"Binds": binds}}}}
	}
	if err := i.reachable(t.Context(), using("/var/run/docker.sock", file, folder)); err != nil {
		t.Fatal(err)
	}
	if err := i.reachable(t.Context(), using(filepath.Join(folder, "gone"))); err != nil && strings.Contains(err.Error(), "macOS") {
		t.Fatal("a missing file was taken for a silent one:", err)
	}
	usual := answerTime
	answerTime = 5 * time.Second
	defer func() { answerTime = usual }()
	if err := i.reachable(t.Context(), using(file, pipe)); err == nil || !strings.Contains(err.Error(), "Kami goes on") {
		t.Fatal("not noticed:", err)
	}
	if left := docker(t, "", "ps", "--all", "--quiet", "--filter", "name="+i.project); left != "" {
		t.Fatal("a container stayed:", left)
	}
}
