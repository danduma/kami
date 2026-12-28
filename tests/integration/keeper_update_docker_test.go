package integration

import (
	"bytes"
	"cmp"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/internal/keeper/protocol"
)

// registry is one of the test's own, where releases are published.
type registry struct {
	t    *testing.T
	name string
}

func newRegistry(t *testing.T) *registry {
	t.Helper()
	if os.Getenv("RUN_DOCKER_INTEGRATION") != "1" {
		t.Skip("set RUN_DOCKER_INTEGRATION=1 after make image image-controller image-keeper")
	}
	name := "kami-registry-" + uuid.NewString()[:8]
	r := &registry{t: t}
	r.docker("run", "--detach", "--name", name, "--publish", "127.0.0.1::5000", "registry:2")
	r.name = "localhost:" + r.docker("inspect", "--format", `{{(index (index .NetworkSettings.Ports "5000/tcp") 0).HostPort}}`, name)
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "--force", "--volumes", name).Run()
		// By their identity, because an image that came by its content has no tag.
		out, _ := exec.Command("docker", "images", "--digests", "--format", "{{.Repository}} {{.Tag}} {{.Digest}}").Output()
		for line := range strings.Lines(string(out)) {
			if at := strings.Fields(line); len(at) == 3 && strings.HasPrefix(at[0], r.name+"/") {
				_ = exec.Command("docker", "rmi", at[0]+":"+at[1]).Run()
				_ = exec.Command("docker", "rmi", at[0]+"@"+at[2]).Run()
			}
		}
	})
	return r
}

func (r *registry) docker(args ...string) string {
	r.t.Helper()
	out, err := exec.CommandContext(r.t.Context(), "docker", args...).Output()
	if err != nil {
		r.t.Fatalf("docker %s: %v", strings.Join(args, " "), err)
	}
	return strings.TrimSpace(string(out))
}

// publish makes an image the newest one, as a release does. No name on this computer changes.
func (r *registry) publish(image, role, tag string) {
	r.t.Helper()
	name := r.name + "/kami-" + role
	r.docker("tag", image, name+":"+tag)
	r.docker("push", "--quiet", name+":"+tag)
	address := "http://127.0.0.1:" + strings.TrimPrefix(r.name, "localhost:") + "/v2/kami-" + role + "/manifests/"
	ask := func(method, tag, kind string, body []byte) (string, []byte) {
		request, _ := http.NewRequestWithContext(r.t.Context(), method, address+tag, bytes.NewReader(body))
		if body == nil {
			for _, kind := range []string{"application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json"} {
				request.Header.Add("Accept", kind)
			}
		} else {
			request.Header.Set("Content-Type", kind)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			r.t.Fatal(err)
		}
		defer response.Body.Close()
		answer, _ := io.ReadAll(response.Body)
		if response.StatusCode >= 300 {
			r.t.Fatalf("%s %s: %d %s", method, tag, response.StatusCode, answer)
		}
		return response.Header.Get("Content-Type"), answer
	}
	kind, manifest := ask(http.MethodGet, tag, "", nil)
	ask(http.MethodPut, "latest", kind, manifest)
}

// TestDockerAnUpdateBringsTheChangesAlong takes a newer release from a registry, carries a change
// over to it, installs both at once, and goes back to the release before.
func TestDockerAnUpdateBringsTheChangesAlong(t *testing.T) {
	r := newRegistry(t)
	images := map[string]string{}
	for _, role := range []string{"host", "controller"} {
		variable := "HARNESS_TEST_" + strings.ToUpper(role) + "_IMAGE"
		images[role] = cmp.Or(os.Getenv(variable), "ghcr.io/kamiagent/kami-"+role+":latest")
		r.publish(images[role], role, "one")
		r.docker("pull", "--quiet", r.name+"/kami-"+role+":latest")
		t.Setenv(variable, r.name+"/kami-"+role+":latest")
	}
	s := newSite(t)
	s.write("first")
	s.source("") // It waits for the door.
	const send = `-H 'Content-Type: application/json' -d `

	s.door("-X POST http://keeper/v1/look")
	if status := s.status(); !status.Published || status.Newer != nil || status.Looked == nil {
		t.Fatalf("the installed release is taken for a newer one: %+v", status)
	}

	// Half of a release is not one.
	release := func(role, revision string) string {
		return s.image("two-"+role+"-"+revision, images[role], "LABEL org.opencontainers.image.version=v2.0 org.opencontainers.image.revision="+revision)
	}
	update := func() string {
		s.door("-X POST http://keeper/v1/look")
		newer := s.status().Newer
		if newer == nil {
			t.Fatal("the newer release is not seen")
		}
		s.door(send + `'{"version":"` + newer.ID + `"}' http://keeper/v1/update`)
		return newer.ID
	}
	r.publish(release("host", "b"), "host", "two")
	r.publish(release("controller", "a"), "controller", "half")
	if build, _ := s.built(update(), 5*time.Minute); build.State != protocol.BuildFailed || !strings.Contains(build.Error, "being published") {
		t.Fatalf("%+v", build)
	}
	r.publish(release("controller", "b"), "controller", "two")
	id := update()
	if build, seen := s.built(id, 10*time.Minute); build.State != protocol.BuildReady || !build.Controller {
		t.Fatalf("%v %+v", seen, build)
	}
	before := s.works("factory", "first")

	// The change goes on top of the new release, whose source is asked for by its name.
	source, put := s.source(id)
	page, err := os.ReadFile(filepath.Join(source, "frontend/index.html"))
	if err != nil {
		t.Fatal(err)
	}
	put("frontend/index.html", strings.Replace(string(page), "<head>", "<head><meta name=\"changed\" content=\"by the owner\">", 1))
	s.send("carried", source, "&on="+id)
	if build, seen := s.built("carried", 40*time.Minute); build.State != protocol.BuildReady || !build.Controller {
		t.Fatalf("%v %+v", seen, build)
	}
	s.door(send + `'{"version":"carried"}' http://keeper/v1/install`)
	s.eventually("the new release runs with the change", func() bool { status := s.status(); return status.Running == "carried" && status.Phase == "" })
	s.works("carried", "first")
	latest := func(role string) string {
		return s.docker("inspect", "--format", `{{index .Config.Labels "org.opencontainers.image.revision"}}`, r.name+"/kami-"+role+":latest")
	}
	if latest("host") == "b" {
		t.Fatal("the release took the place of the old one before it was kept")
	}
	s.door(send + `'{"version":"carried"}' http://keeper/v1/keep`)
	s.eventually("the release is the installation's", func() bool { return s.status().Release != before.Release })
	if got := s.docker("inspect", "--format", `{{index .Config.Labels "org.opencontainers.image.revision"}}`, "kami-factory/host:"+s.project); got != "b" || latest("host") != "b" {
		t.Fatalf("the installation has the Host of %q, and Compose that of %q", got, latest("host"))
	}
	status := s.works("carried", "first")
	if status.Newer != nil {
		t.Fatalf("the installed release is still a newer one: %+v", status.Newer)
	}

	// Compose starts what runs, not what was there before.
	s.docker(append(s.compose, "up", "--detach", "--wait")...)
	s.works("carried", "first")

	old := ""
	for _, version := range status.Versions {
		if version.Release == before.Release {
			old = version.ID
		}
	}
	if old == "" || old == "factory" {
		t.Fatalf("nobody can go back to the release before: %+v", status.Versions)
	}
	s.door(send + `'{"version":"` + old + `"}' http://keeper/v1/choose`)
	s.eventually("the release before runs", func() bool { status := s.status(); return status.Running == old && status.Phase == "" })
	s.works(old, "first")
	if out := s.docker(append(s.compose, "exec", "-T", "controller", "wget", "-qO-", "http://127.0.0.1:8080/v1/interface")...); out != `{"changed":""}` {
		t.Fatal(out)
	}
}
