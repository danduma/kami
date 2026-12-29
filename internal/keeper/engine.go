// Package keeper is the recovery service. It keeps the versions of Kami that an
// installation has, puts one in the place of another, and always finds the way back to one
// that worked. It is built from releases only, and nothing in a Host can change it.
package keeper

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"time"
)

// object is a value of the Docker Engine API as it came. What this program does not know
// has to survive when a container is created again.
type object = map[string]any

var errMissing = errors.New("not found in Docker")

// Engine talks to the Docker Engine through its socket.
type Engine struct{ client *http.Client }

// OpenEngine uses the socket that DOCKER_HOST names, or the usual one.
func OpenEngine() (*Engine, error) {
	address := cmp.Or(os.Getenv("DOCKER_HOST"), "unix:///var/run/docker.sock")
	socket, ok := strings.CutPrefix(address, "unix://")
	if !ok {
		return nil, fmt.Errorf("the recovery service needs a Docker socket, not %s", address)
	}
	return &Engine{&http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, "unix", socket)
	}}}}, nil
}

func (e *Engine) call(ctx context.Context, method, path string, query url.Values, in, out any) error {
	var body io.Reader
	if in != nil {
		data, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(data)
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://docker"+path+"?"+query.Encode(), body)
	if err != nil {
		return err
	}
	if in != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := e.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode >= 400 {
		var problem struct{ Message string }
		_ = json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&problem)
		if response.StatusCode == http.StatusNotFound {
			return fmt.Errorf("%w: %s", errMissing, problem.Message)
		}
		return fmt.Errorf("Docker answered %d: %s", response.StatusCode, problem.Message)
	}
	if out == nil {
		_, err = io.Copy(io.Discard, response.Body)
		return err
	}
	if out, ok := out.(*text); ok {
		data, err := io.ReadAll(io.LimitReader(response.Body, maxOutput))
		*out = text(data)
		return errors.Join(err, drain(response.Body))
	}
	return json.NewDecoder(response.Body).Decode(out)
}

// drain waits for the end of a command that says more than anyone wants to know.
func drain(from io.Reader) error { _, err := io.Copy(io.Discard, from); return err }

func (e *Engine) container(ctx context.Context, name string) (object, error) {
	var out object
	return out, e.call(ctx, http.MethodGet, "/containers/"+url.PathEscape(name)+"/json", nil, nil, &out)
}

func (e *Engine) image(ctx context.Context, ref string) (object, error) {
	var out object
	return out, e.call(ctx, http.MethodGet, "/images/"+ref+"/json", nil, nil, &out)
}

// raw sends or fetches something that is not JSON. The caller closes the answer.
func (e *Engine) raw(ctx context.Context, method, path string, query url.Values, body io.Reader) (io.ReadCloser, error) {
	request, err := http.NewRequestWithContext(ctx, method, "http://docker"+path+"?"+query.Encode(), body)
	if err != nil {
		return nil, err
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/x-tar")
	}
	response, err := e.client.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 300 {
		return response.Body, nil
	}
	defer response.Body.Close()
	var problem struct{ Message string }
	_ = json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&problem)
	if response.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("%w: %s", errMissing, problem.Message)
	}
	return nil, fmt.Errorf("Docker answered %d: %s", response.StatusCode, problem.Message)
}

// put unpacks a tar archive in a folder of a container, which need not run.
func (e *Engine) put(ctx context.Context, name, folder string, archive io.Reader) error {
	answer, err := e.raw(ctx, http.MethodPut, "/containers/"+url.PathEscape(name)+"/archive", url.Values{"path": {folder}}, archive)
	if err != nil {
		return err
	}
	return answer.Close()
}

// get packs a file or folder of a container. The names in the archive begin with its own.
func (e *Engine) get(ctx context.Context, name, path string) (io.ReadCloser, error) {
	return e.raw(ctx, http.MethodGet, "/containers/"+url.PathEscape(name)+"/archive", url.Values{"path": {path}}, nil)
}

// pause holds all programs of a container where they are.
func (e *Engine) pause(ctx context.Context, name string) error {
	return e.call(ctx, http.MethodPost, "/containers/"+url.PathEscape(name)+"/pause", nil, nil, nil)
}

func (e *Engine) unpause(ctx context.Context, name string) error {
	return e.call(ctx, http.MethodPost, "/containers/"+url.PathEscape(name)+"/unpause", nil, nil, nil)
}

func (e *Engine) removeVolume(ctx context.Context, name string) error {
	err := e.call(ctx, http.MethodDelete, "/volumes/"+url.PathEscape(name), nil, nil, nil)
	if errors.Is(err, errMissing) {
		return nil
	}
	return err
}

// tag gives an image a name that keeps Docker from cleaning it up.
func (e *Engine) tag(ctx context.Context, image, repository, tag string) error {
	return e.call(ctx, http.MethodPost, "/images/"+image+"/tag", url.Values{"repo": {repository}, "tag": {tag}}, nil, nil)
}

func (e *Engine) stop(ctx context.Context, name string, wait time.Duration) error {
	err := e.call(ctx, http.MethodPost, "/containers/"+url.PathEscape(name)+"/stop", url.Values{"t": {fmt.Sprint(int(wait.Seconds()))}}, nil, nil)
	if errors.Is(err, errMissing) {
		return nil
	}
	return err
}

// remove deletes a container. Its volumes stay, also those without a name.
func (e *Engine) remove(ctx context.Context, name string) error {
	err := e.call(ctx, http.MethodDelete, "/containers/"+url.PathEscape(name), url.Values{"force": {"1"}, "v": {"0"}}, nil, nil)
	if errors.Is(err, errMissing) {
		return nil
	}
	return err
}

// Recipe is all that is needed to create a container again, from whatever image. It is saved
// before the container is removed, so that a crash in between loses nothing. It holds the
// container's variables, among them secrets.
type Recipe struct {
	Role   string `json:"role"` // one of the roles in docker.go
	Name   string `json:"name"`
	Create object `json:"create"`
	// Ports are those that Docker chose. They are asked for again, and given up if taken.
	Ports object `json:"ports,omitempty"`
}

// recipe takes the settings of a container apart from those that came from its image.
func (e *Engine) recipe(ctx context.Context, name string) (Recipe, error) {
	container, err := e.container(ctx, name)
	if err != nil {
		return Recipe{}, err
	}
	id, _ := container["Image"].(string)
	image, err := e.image(ctx, id)
	if err != nil {
		return Recipe{}, fmt.Errorf("the image of %s: %w", name, err)
	}
	return recipeOf(container, image)
}

func recipeOf(container, image object) (Recipe, error) {
	id, _ := container["Id"].(string)
	name, _ := container["Name"].(string)
	config, host := object{}, object{}
	if len(id) < 12 || name == "" || !clone(container["Config"], &config) || !clone(container["HostConfig"], &host) {
		return Recipe{}, errors.New("Docker described a container without its settings")
	}
	short := id[:12]
	from, _ := image["Config"].(object)
	for _, key := range []string{"Cmd", "Entrypoint", "WorkingDir", "User", "StopSignal", "Healthcheck", "Shell"} {
		if reflect.DeepEqual(config[key], from[key]) {
			delete(config, key)
		}
	}
	for _, key := range []string{"Labels", "ExposedPorts", "Volumes"} {
		own, _ := config[key].(object)
		theirs, _ := from[key].(object)
		maps.DeleteFunc(own, func(name string, value any) bool {
			other, there := theirs[name]
			return there && reflect.DeepEqual(value, other)
		})
	}
	theirs := list(from["Env"])
	config["Env"] = slices.DeleteFunc(list(config["Env"]), func(entry any) bool { return slices.Contains(theirs, entry) })
	if config["Hostname"] == short {
		delete(config, "Hostname")
	}

	// A volume without a name would be replaced by a new and empty one.
	named := map[any]bool{}
	for _, bind := range list(host["Binds"]) {
		if parts := strings.Split(fmt.Sprint(bind), ":"); len(parts) > 1 {
			named[parts[1]] = true
		}
	}
	mounts := list(host["Mounts"])
	for _, mount := range mounts {
		if mount, ok := mount.(object); ok {
			named[mount["Target"]] = true
		}
	}
	for _, mount := range list(container["Mounts"]) {
		if mount, ok := mount.(object); ok && mount["Type"] == "volume" && !named[mount["Destination"]] {
			mounts = append(mounts, object{"Type": "volume", "Source": mount["Name"], "Target": mount["Destination"], "ReadOnly": mount["RW"] == false})
		}
	}
	host["Mounts"] = mounts

	settings, _ := container["NetworkSettings"].(object)
	endpoints := object{}
	networks, _ := settings["Networks"].(object)
	for network, value := range networks {
		endpoint, _ := value.(object)
		again := object{}
		for _, key := range []string{"IPAMConfig", "Links", "DriverOpts", "GwPriority"} {
			if endpoint[key] != nil {
				again[key] = endpoint[key]
			}
		}
		again["Aliases"] = slices.DeleteFunc(slices.Clone(list(endpoint["Aliases"])), func(alias any) bool { return alias == short })
		endpoints[network] = again
	}
	config["Image"] = container["Image"] // for a container whose image stays
	config["HostConfig"] = host
	config["NetworkingConfig"] = object{"EndpointsConfig": endpoints}
	ports, _ := settings["Ports"].(object)
	return Recipe{Name: strings.TrimPrefix(name, "/"), Create: config, Ports: ports}, nil
}

func list(value any) []any { out, _ := value.([]any); return out }

func clone(from any, to *object) bool {
	if _, ok := from.(object); !ok {
		return false
	}
	data, err := json.Marshal(from)
	return err == nil && json.Unmarshal(data, to) == nil
}

// create makes the container of a recipe from an image and starts it. One of that name is
// removed first, so it can be repeated after any interruption. change may be nil.
func (e *Engine) create(ctx context.Context, recipe Recipe, image string, change func(create object)) error {
	try := func(keepPorts bool) error {
		if err := e.remove(ctx, recipe.Name); err != nil {
			return err
		}
		var body object
		if !clone(recipe.Create, &body) {
			return errors.New("the saved settings of the container cannot be read")
		}
		body["Image"] = image
		if keepPorts {
			host, _ := body["HostConfig"].(object)
			host["PortBindings"] = samePorts(host["PortBindings"], recipe.Ports)
		}
		if change != nil {
			change(body)
		}
		var has struct{ NCPU int64 }
		if err := e.call(ctx, http.MethodGet, "/info", nil, nil, &has); err != nil {
			return err
		}
		fewerCPUs(body, has.NCPU)
		if err := e.call(ctx, http.MethodPost, "/containers/create", url.Values{"name": {recipe.Name}}, body, nil); err != nil {
			return err
		}
		return e.call(ctx, http.MethodPost, "/containers/"+url.PathEscape(recipe.Name)+"/start", nil, nil, nil)
	}
	kept := try(true)
	if kept == nil || ctx.Err() != nil {
		return kept
	}
	// Another program may have taken the port in the meantime. The Controller finds a new one.
	if err := try(false); err != nil {
		return errors.Join(kept, err)
	}
	return nil
}

// fewerCPUs fits a saved limit to a Docker that has become smaller since, which would refuse it.
func fewerCPUs(create object, has int64) {
	host, _ := create["HostConfig"].(object)
	if limit, _ := host["NanoCpus"].(float64); has > 0 && limit > float64(has)*1e9 {
		host["NanoCpus"] = has * 1e9
	}
}

// samePorts asks for the ports that Docker had chosen itself.
func samePorts(bindings any, chosen object) any {
	wanted, ok := bindings.(object)
	if !ok {
		return bindings
	}
	for port, value := range wanted {
		had := list(chosen[port])
		for index, one := range list(value) {
			binding, _ := one.(object)
			if number, _ := binding["HostPort"].(string); number != "" && number != "0" {
				continue
			}
			for _, before := range had {
				before, _ := before.(object)
				if binding["HostIp"] == before["HostIp"] || len(had) == 1 {
					list(value)[index] = object{"HostIp": binding["HostIp"], "HostPort": before["HostPort"]}
					break
				}
			}
		}
	}
	return wanted
}

// find lists the containers with all of the given labels, also those that do not run.
func (e *Engine) find(ctx context.Context, labels ...string) ([]string, error) {
	filters, err := json.Marshal(map[string][]string{"label": labels})
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID string `json:"Id"`
	}
	if err := e.call(ctx, http.MethodGet, "/containers/json", url.Values{"all": {"1"}, "filters": {string(filters)}}, nil, &rows); err != nil {
		return nil, err
	}
	out := make([]string, len(rows))
	for index, row := range rows {
		out[index] = row.ID
	}
	return out, nil
}

// untag takes a name from an image. The image stays as long as it has another one.
func (e *Engine) untag(ctx context.Context, name string) error {
	err := e.call(ctx, http.MethodDelete, "/images/"+name, url.Values{"noprune": {"1"}}, nil, nil)
	if errors.Is(err, errMissing) {
		return nil
	}
	return err
}

// Failed is a command that ran in a container and did not end well.
type Failed struct {
	Code   int
	Output string
}

func (e Failed) Error() string { return fmt.Sprintf("it ended with %d: %s", e.Code, e.Output) }

const maxOutput = 16 << 10

// inside runs a command in a running container.
func (e *Engine) inside(ctx context.Context, name string, command ...string) (string, error) {
	var made struct {
		ID string `json:"Id"`
	}
	// With a terminal the output comes as it is, without the frames of Docker.
	if err := e.call(ctx, http.MethodPost, "/containers/"+url.PathEscape(name)+"/exec", nil, object{"Cmd": command, "AttachStdout": true, "AttachStderr": true, "Tty": true}, &made); err != nil {
		return "", err
	}
	output, err := e.stream(ctx, http.MethodPost, "/exec/"+made.ID+"/start", nil, object{"Detach": false, "Tty": true})
	if err != nil {
		return "", err
	}
	var ended struct{ ExitCode int }
	if err := e.call(ctx, http.MethodGet, "/exec/"+made.ID+"/json", nil, nil, &ended); err != nil {
		return "", err
	}
	if ended.ExitCode != 0 {
		return output, Failed{ended.ExitCode, output}
	}
	return output, nil
}

// aside runs a command in a container of its own, which is gone when it ends. It reaches
// only the given network, or none.
func (e *Engine) aside(ctx context.Context, name, image, network string, mounts []object, command ...string) (string, error) {
	if err := e.remove(ctx, name); err != nil { // One from before a crash could still be at work.
		return "", err
	}
	defer func() {
		cleanup, done := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer done()
		_ = e.remove(cleanup, name)
	}()
	body := object{"Image": image, "Entrypoint": command[:1], "Cmd": command[1:], "Tty": true,
		"Labels":     object{"io.kami.component": "keeper-helper"},
		"HostConfig": object{"Mounts": mounts, "NetworkMode": cmp.Or(network, "none"), "Init": true}}
	if err := e.call(ctx, http.MethodPost, "/containers/create", url.Values{"name": {name}}, body, nil); err != nil {
		return "", err
	}
	if err := e.call(ctx, http.MethodPost, "/containers/"+name+"/start", nil, nil, nil); err != nil {
		return "", err
	}
	var ended struct{ StatusCode int }
	if err := e.call(ctx, http.MethodPost, "/containers/"+name+"/wait", nil, nil, &ended); err != nil {
		return "", err
	}
	output, err := e.stream(ctx, http.MethodGet, "/containers/"+name+"/logs", url.Values{"stdout": {"1"}, "stderr": {"1"}}, nil)
	if err == nil && ended.StatusCode != 0 {
		err = Failed{ended.StatusCode, output}
	}
	return output, err
}

func (e *Engine) stream(ctx context.Context, method, path string, query url.Values, in any) (string, error) {
	var out text
	if err := e.call(ctx, method, path, query, in, &out); err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// text takes an answer that is not JSON.
type text string
