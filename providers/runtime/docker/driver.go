package docker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"kami/internal/keeper/protocol"
	"kami/runtime"
	api "kami/thirdparty/docker"
)

const prefix = "io.kami."

var safe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]*$`)

type Commands interface {
	Run(context.Context, map[string]string, ...string) ([]byte, error)
}
type Driver struct {
	Client Commands
	// PublishedHost is the Docker host address as seen by Controller.
	PublishedHost string
	// Keeper is the folder that the Controller shares with the recovery service, and
	// KeeperVolume the volume that it is on. Without one there is no recovery service.
	Keeper, KeeperVolume string
}

// UseKeeper finds the volume of the shared folder at the Controller's own container.
func (d *Driver) UseKeeper(ctx context.Context, folder, container string) error {
	// A Host may see only its own folder of the volume, which older versions cannot do.
	raw, err := d.Client.Run(ctx, nil, "version", "--format", "{{.Server.APIVersion}}")
	if err != nil {
		return err
	}
	var major, minor int
	if _, err := fmt.Sscanf(strings.TrimSpace(string(raw)), "%d.%d", &major, &minor); err != nil {
		return fmt.Errorf("the version of Docker: %w", err)
	}
	if major == 1 && minor < 45 {
		return errors.New("it needs Docker 26 or newer")
	}
	raw, err = d.Client.Run(ctx, nil, "container", "inspect", "--format", "{{json .Mounts}}", container)
	if err != nil {
		return err
	}
	var mounts []struct{ Type, Name, Destination string }
	if err := json.Unmarshal(raw, &mounts); err != nil {
		return err
	}
	for _, mount := range mounts {
		if mount.Type == "volume" && mount.Destination == folder {
			d.Keeper, d.KeeperVolume = folder, mount.Name
			return nil
		}
	}
	return fmt.Errorf("the Controller has no volume at %s", folder)
}

// free waits until the recovery service lets the account's Host start.
func (d *Driver) free(ctx context.Context, account string) error {
	for {
		if _, err := os.Stat(protocol.HoldFile(d.Keeper, account)); errors.Is(err, fs.ErrNotExist) {
			return nil
		} else if err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return errors.New("the recovery service is putting another version of Kami in place")
		case <-time.After(time.Second):
		}
	}
}

func New() *Driver           { return &Driver{Client: api.Client{}} }
func (*Driver) Name() string { return "docker" }
func (*Driver) Capabilities() runtime.Capabilities {
	return runtime.Capabilities{StorageTypes: []string{"container"}, RestartStopped: true, NativeStop: true}
}
func (*Driver) Validate(s runtime.Spec) error {
	if !safe.MatchString(s.DeploymentID) || s.RunID == "" || s.Image == "" {
		return errors.New("invalid Docker Host identity/image")
	}
	if s.Storage.Type != "container" {
		return errors.New("unsupported Docker storage")
	}
	return nil
}
func (d *Driver) Preflight(ctx context.Context, s runtime.Spec) error {
	if err := d.Validate(s); err != nil {
		return err
	}
	if _, err := d.Client.Run(ctx, nil, "info", "--format", "{{.ServerVersion}}"); err != nil {
		return err
	}
	if _, err := d.Client.Run(ctx, nil, "image", "inspect", s.Image); err != nil {
		return fmt.Errorf("Host image unavailable locally; build or load HOST_IMAGE before starting: %w", err)
	}
	return nil
}

type inspection struct {
	ID              string `json:"Id"`
	Config          struct{ Labels map[string]string }
	State           struct{ Running bool }
	NetworkSettings struct {
		Ports map[string][]struct{ HostIP, HostPort string }
	}
}

func (d *Driver) Inspect(ctx context.Context, ref runtime.ResourceRef) (runtime.Instance, error) {
	b, err := d.Client.Run(ctx, nil, "container", "inspect", ref.ID)
	if err != nil {
		if strings.Contains(err.Error(), "No such") || strings.Contains(err.Error(), "not found") {
			return runtime.Instance{}, runtime.ErrNotFound
		}
		return runtime.Instance{}, err
	}
	var objects []inspection
	if json.Unmarshal(b, &objects) != nil || len(objects) != 1 {
		return runtime.Instance{}, errors.New("invalid Docker inspect reply")
	}
	o := objects[0]
	labels := o.Config.Labels
	if labels[prefix+"component"] != "host" {
		return runtime.Instance{}, errors.New("Docker resource is not a kami Host")
	}
	state := "stopped"
	endpoint := ""
	if o.State.Running {
		state = "running"
		for _, p := range o.NetworkSettings.Ports["8080/tcp"] {
			if p.HostPort != "" {
				host := p.HostIP
				if d.PublishedHost != "" {
					host = d.PublishedHost
				} else if host == "0.0.0.0" || host == "::" {
					host = "127.0.0.1"
				}
				endpoint = "http://" + net.JoinHostPort(host, p.HostPort)
				break
			}
		}
	}
	return runtime.Instance{Ref: runtime.ResourceRef{Provider: "docker", ID: o.ID}, DeploymentID: labels[prefix+"deployment-id"], RunID: labels[prefix+"run-id"], State: state, Endpoint: endpoint}, nil
}

func containerName(s runtime.Spec) string {
	return "kami-" + s.RunID
}

func DataVolumeName(deploymentID string) string {
	return "kami-" + deploymentID + "-data"
}

func (d *Driver) Find(ctx context.Context, s runtime.Spec) (runtime.Instance, error) {
	return d.Inspect(ctx, runtime.ResourceRef{Provider: "docker", ID: containerName(s)})
}

func (d *Driver) Ensure(ctx context.Context, s runtime.Spec) (runtime.Instance, error) {
	if err := d.Validate(s); err != nil {
		return runtime.Instance{}, err
	}
	if d.KeeperVolume != "" {
		if err := d.free(ctx, s.DeploymentID); err != nil {
			return runtime.Instance{}, err
		}
		if _, err := d.Client.Run(ctx, nil, "image", "inspect", protocol.Mine+":"+s.DeploymentID); err == nil {
			s.Image = protocol.Mine + ":" + s.DeploymentID
		}
		// Docker does not mount a folder of a volume that is not there.
		if err := os.MkdirAll(filepath.Join(d.Keeper, s.DeploymentID), 0o700); err != nil {
			return runtime.Instance{}, err
		}
	}
	name := containerName(s)
	current, err := d.Find(ctx, s)
	if err == nil {
		if current.DeploymentID != s.DeploymentID || current.RunID != s.RunID {
			return current, errors.New("existing Docker Host belongs to a different deployment or run")
		}
		if current.State == "running" {
			return current, nil
		}
		// Whatever was changed in the container's own files ends with it: a chat with full
		// access can write in the system folders that the Host uses. Its data is on the volume.
		if _, missing := d.Client.Run(ctx, nil, "image", "inspect", s.Image); missing != nil {
			// Nothing to make a new one from, and an old Host is better than none.
			if _, err = d.Client.Run(ctx, nil, "start", current.Ref.ID); err != nil {
				return current, err
			}
			return d.Inspect(ctx, current.Ref)
		}
		if err := d.Delete(ctx, current.Ref); err != nil {
			return current, err
		}
	} else if !errors.Is(err, runtime.ErrNotFound) {
		return current, err
	}
	endpointHost := s.Docker.EndpointHost
	if endpointHost == "" {
		endpointHost = "127.0.0.1"
	}
	cpus, memory := d.room(ctx)
	// Chromium uses multiple processes and threads for each named browser.
	args := []string{
		"run", "--pull=never", "--detach", "--init", "--name", name,
		"--add-host", "host.docker.internal:host-gateway",
		"--publish", net.JoinHostPort(endpointHost, "") + ":8080",
		"--pids-limit", "1024", "--memory", memory, "--cpus", cpus,
		"--shm-size", "512m", "--workdir", "/root/harness",
		"--mount", "type=volume,source=" + DataVolumeName(s.DeploymentID) + ",target=/root/harness",
	}
	if d.KeeperVolume != "" {
		args = append(args, "--mount", "type=volume,source="+d.KeeperVolume+",target=/root/harness/.dsh/keeper,volume-subpath="+s.DeploymentID+",readonly")
	}
	for key, value := range map[string]string{"component": "host", "deployment-id": s.DeploymentID, "run-id": s.RunID} {
		args = append(args, "--label", prefix+key+"="+value)
	}
	if s.Docker.Platform != "" {
		args = append(args, "--platform", s.Docker.Platform)
	}
	keys := make([]string, 0, len(s.Environment))
	for key := range s.Environment {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		args = append(args, "--env", key)
	}
	args = append(args, s.Image)
	if _, err = d.Client.Run(ctx, s.Environment, args...); err != nil {
		return current, err
	}
	return d.Inspect(ctx, runtime.ResourceRef{Provider: "docker", ID: name})
}

// room is what a Host may use: 4 CPUs and 8 GiB, or less if Docker has less. Docker refuses more CPUs
// than it has. On a small virtual machine a Host without a fitting limit takes Redis down with it.
func (d *Driver) room(ctx context.Context) (cpus, memory string) {
	const most, spare = 8192, 512 // MiB
	count, size := 4, int64(most)
	raw, err := d.Client.Run(ctx, nil, "info", "--format", "{{.NCPU}} {{.MemTotal}}")
	var has int
	var total int64
	if _, scan := fmt.Sscan(string(raw), &has, &total); err == nil && scan == nil && has > 0 {
		count = min(count, has)
		if total >>= 20; total > 2*spare {
			size = min(size, total-spare)
		}
	}
	return strconv.Itoa(count), strconv.FormatInt(size, 10) + "m"
}

func (d *Driver) Stop(ctx context.Context, r runtime.ResourceRef) error {
	_, err := d.Client.Run(ctx, nil, "stop", "--time", "20", r.ID)
	if err != nil && strings.Contains(err.Error(), "No such") {
		return nil
	}
	return err
}
func (d *Driver) Delete(ctx context.Context, r runtime.ResourceRef) error {
	_, err := d.Client.Run(ctx, nil, "rm", "--force", r.ID)
	if err != nil && strings.Contains(err.Error(), "No such") {
		return nil
	}
	return err
}
