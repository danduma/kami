package docker

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"kami/runtime"
)

// engine answers like Docker for one container.
type engine struct {
	running, exists, image bool
	calls                  []string
}

func (e *engine) Run(_ context.Context, _ map[string]string, args ...string) ([]byte, error) {
	e.calls = append(e.calls, args[0])
	switch args[0] {
	case "container":
		if !e.exists {
			return nil, errors.New("No such container")
		}
		state := "false"
		if e.running {
			state = "true"
		}
		return []byte(`[{"Id":"container","Config":{"Labels":{"io.kami.component":"host","io.kami.deployment-id":"d","io.kami.run-id":"r"}},"State":{"Running":` + state + `}}]`), nil
	case "image":
		if !e.image {
			return nil, errors.New("No such image")
		}
	case "rm":
		if slices.Contains(args, "--volumes") || slices.Contains(args, "-v") {
			return nil, errors.New("the data must stay")
		}
		e.exists = false
	case "run", "start":
		if args[0] == "run" && e.exists {
			return nil, errors.New("the name is taken")
		}
		e.exists, e.running = true, true
	}
	return nil, nil
}

// A stopped Host starts in a new container, so that nothing a chat changed in the system
// folders of the old one becomes part of the Host.
func TestAStoppedHostStartsInANewContainer(t *testing.T) {
	spec := runtime.Spec{DeploymentID: "d", RunID: "r", Image: "image", Storage: runtime.Storage{Type: "container"}}
	for name, test := range map[string]struct {
		engine engine
		want   string
	}{
		"stopped":                   {engine{exists: true, image: true}, "container image rm info run container"},
		"running":                   {engine{exists: true, running: true, image: true}, "container"},
		"new":                       {engine{image: true}, "container info run container"},
		"stopped without its image": {engine{exists: true}, "container image start container"},
	} {
		t.Run(name, func(t *testing.T) {
			e := test.engine
			instance, err := (&Driver{Client: &e}).Ensure(t.Context(), spec)
			if err != nil || instance.State != "running" {
				t.Fatal(instance, err)
			}
			if got := strings.Join(e.calls, " "); got != test.want {
				t.Fatalf("called %q, want %q", got, test.want)
			}
		})
	}
}

// answers says the same to a question each time.
type answers map[string]string

func (a answers) Run(_ context.Context, _ map[string]string, args ...string) ([]byte, error) {
	if answer, known := a[args[0]]; known {
		return []byte(answer + "\n"), nil
	}
	return nil, errors.New("unexpected: " + strings.Join(args, " "))
}

// On an older Docker no Host would start with a folder of the recovery service, so Kami goes
// without that service there.
func TestTheRecoveryServiceNeedsANewerDocker(t *testing.T) {
	const mounts = `[{"Type":"volume","Name":"kami_keeper-doors","Destination":"/doors"}]`
	for version, usable := range map[string]bool{"1.44": false, "1.45": true, "1.54": true, "2.0": true, "": false} {
		driver := &Driver{Client: answers{"version": version, "container": mounts}}
		err := driver.UseKeeper(t.Context(), "/doors", "controller")
		if (err == nil) != usable || (driver.KeeperVolume != "") != usable {
			t.Errorf("%q: %v, volume %q", version, err, driver.KeeperVolume)
		}
	}
}

// Docker refuses a container with more CPUs than it has, and Kami would not start.
func TestAHostAsksForNoMoreThanDockerHas(t *testing.T) {
	for info, want := range map[string]string{
		"10 34359738368": "4 8192m", "2 3038785536": "2 2386m", "1 1073741824": "1 8192m", "": "4 8192m",
	} {
		cpus, memory := (&Driver{Client: answers{"info": info}}).room(t.Context())
		if got := cpus + " " + memory; got != want {
			t.Errorf("%q: %s, want %s", info, got, want)
		}
	}
}
