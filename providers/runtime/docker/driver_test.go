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
		"stopped":                   {engine{exists: true, image: true}, "container image rm run container"},
		"running":                   {engine{exists: true, running: true, image: true}, "container"},
		"new":                       {engine{image: true}, "container run container"},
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
