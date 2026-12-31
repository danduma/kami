package keeper

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/keeper/protocol"
)

// The roles of the containers that a switch concerns.
const (
	roleHost       = "host"
	roleController = "controller"
	roleRedis      = "redis"
)

const (
	versionRepository = "kami-version/"        // keeps the images of the versions
	lastRepository    = "kami-last/"           // what scripts/recover.sh starts, by account
	factoryRepository = "kami-factory/"        // and those of the release, by Compose project
	dataMount         = "/var/lib/kami-keeper" // of the service's own volume
	copiesFolder      = "copies"
	hostData          = "/root/harness"
	redisData         = "/data"
)

// installation is the place that Keeper works on: the containers of one Compose project and
// the Hosts that its Controller made.
type installation struct {
	engine  *Engine
	project string // of Compose
	image   string // of this service, which also runs the copies
	volume  string // of this service, mounted at dataMount
	folder  string // where that is, for this process
	doors   string // the folder that the Controller shares, with one folder per account
	// controllerName is the image that Compose names for the Controller.
	controllerName string
}

var accountName = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,63}$")

// openInstallation finds out where this service itself runs.
func openInstallation(ctx context.Context, engine *Engine, doors string) (*installation, error) {
	name, err := os.Hostname()
	if err != nil {
		return nil, err
	}
	self, err := engine.container(ctx, name)
	if err != nil {
		return nil, fmt.Errorf("the recovery service has to run in its own container: %w", err)
	}
	config, _ := self["Config"].(object)
	labels, _ := config["Labels"].(object)
	i := &installation{engine: engine, folder: dataMount, doors: doors}
	i.project, _ = labels["com.docker.compose.project"].(string)
	i.image, _ = self["Image"].(string)
	for _, mount := range list(self["Mounts"]) {
		if mount, _ := mount.(object); mount["Destination"] == dataMount && mount["Type"] == "volume" {
			i.volume, _ = mount["Name"].(string)
		}
	}
	if i.project == "" || i.image == "" || i.volume == "" {
		return nil, errors.New("the recovery service was not started by Compose, or has no volume at " + dataMount)
	}
	return i, nil
}

// service finds the one container of a Compose service.
func (i *installation) service(ctx context.Context, name string) (string, error) {
	found, err := i.engine.find(ctx, "com.docker.compose.project="+i.project, "com.docker.compose.service="+name, "com.docker.compose.oneoff=False")
	if err == nil && len(found) != 1 {
		err = fmt.Errorf("the installation has %d containers for %s instead of one", len(found), name)
	}
	if err != nil {
		return "", err
	}
	return found[0], nil
}

func (i *installation) hosts(ctx context.Context, account string) ([]string, error) {
	return i.engine.find(ctx, "io.kami.component=host", "io.kami.deployment-id="+account)
}

func (i *installation) recipes(ctx context.Context, account string, from, to Version) ([]Recipe, error) {
	hosts, err := i.hosts(ctx, account)
	if err != nil {
		return nil, err
	}
	if len(hosts) != 1 {
		return nil, fmt.Errorf("the account has %d Hosts instead of one; open Kami first", len(hosts))
	}
	places := []struct{ role, id string }{{roleHost, hosts[0]}}
	if from.Controller != to.Controller {
		for _, role := range []string{roleController, roleRedis} {
			id, err := i.service(ctx, role)
			if err != nil {
				return nil, err
			}
			places = append(places, struct{ role, id string }{role, id})
		}
	}
	out := make([]Recipe, 0, len(places))
	for _, place := range places {
		recipe, err := i.engine.recipe(ctx, place.id)
		if err != nil {
			return nil, err
		}
		recipe.Role = place.role
		out = append(out, recipe)
	}
	return out, nil
}

// helper runs this program's own code on volumes that it does not have mounted itself.
func (i *installation) helper(ctx context.Context, action string, data object, arguments ...string) (string, error) {
	mounts := []object{{"Type": "volume", "Source": i.volume, "Target": dataMount}, data}
	return i.engine.aside(ctx, i.project+"-keeper-helper", i.image, "", mounts, append([]string{"/usr/local/bin/keeper", action}, arguments...)...)
}

// volumeAt finds the volume that a container has at a path.
func volumeAt(recipe Recipe, target string) (string, error) {
	host, _ := recipe.Create["HostConfig"].(object)
	for _, mount := range list(host["Mounts"]) {
		if mount, _ := mount.(object); mount["Target"] == target && mount["Type"] == "volume" {
			if name, _ := mount["Source"].(string); name != "" {
				return name, nil
			}
		}
	}
	for _, bind := range list(host["Binds"]) {
		parts := strings.Split(fmt.Sprint(bind), ":")
		if len(parts) > 1 && parts[1] == target && !strings.HasPrefix(parts[0], "/") {
			return parts[0], nil
		}
	}
	return "", fmt.Errorf("%s has no volume at %s", recipe.Name, target)
}

func data(volume string, change bool) object {
	return object{"Type": "volume", "Source": volume, "Target": "/data", "ReadOnly": !change}
}

func (i *installation) room(ctx context.Context, account string) error {
	return i.roomBeside(ctx, account, 0)
}

// roomBeside fails if there is not enough space for a copy of the data and something else.
func (i *installation) roomBeside(ctx context.Context, account string, beside uint64) error {
	hosts, err := i.hosts(ctx, account)
	if err != nil || len(hosts) != 1 {
		return errors.Join(err, fmt.Errorf("the account has %d Hosts instead of one", len(hosts)))
	}
	recipe, err := i.engine.recipe(ctx, hosts[0])
	if err != nil {
		return err
	}
	volume, err := volumeAt(recipe, hostData)
	if err != nil {
		return err
	}
	return outcome(i.helper(ctx, "room", data(volume, false), "--kind", roleHost, "--beside", strconv.FormatUint(beside, 10)))
}

// answerTime is long enough for a slow disk. A folder that hangs does so for hours.
var answerTime = 30 * time.Second

// reachable reads what the containers have of the computer's own folders. On a Mac all of them
// hang while macOS asks on its screen whether Docker may open one, whoever caused that.
func (i *installation) reachable(ctx context.Context, recipes []Recipe) error {
	sources := sharedPaths(recipes)
	if len(sources) == 0 {
		return nil
	}
	mounts, command := []object{}, []string{"sh", "-c", `for p; do [ -d "$p" ] || cat "$p" >/dev/null || exit 1; done`, "sh"}
	for index, source := range sources {
		target := fmt.Sprintf("/shared/%d", index)
		mounts, command = append(mounts, object{"Type": "bind", "Source": source, "Target": target, "ReadOnly": true}), append(command, target)
	}
	look, cancel := context.WithTimeout(ctx, answerTime)
	defer cancel()
	err := outcome(i.engine.aside(look, i.project+"-keeper-helper-shared", i.image, "", mounts, command...))
	if err != nil && look.Err() != nil && ctx.Err() == nil {
		return fmt.Errorf("Docker cannot read %s at the moment, so nothing was changed and Kami goes on. On a Mac, look at the screen of the computer that Kami runs on: macOS may be asking there whether Docker may use a folder. Answer it and try again", strings.Join(sources, " and "))
	}
	return err
}

// sharedPaths are the files and folders of the computer itself that containers use, without
// Docker's socket, which is not in a shared folder.
func sharedPaths(recipes []Recipe) []string {
	var out []string
	add := func(source string) {
		if strings.HasPrefix(source, "/") && !strings.HasSuffix(source, ".sock") && !slices.Contains(out, source) {
			out = append(out, source)
		}
	}
	for _, recipe := range recipes {
		host, _ := recipe.Create["HostConfig"].(object)
		for _, bind := range list(host["Binds"]) {
			source, _, _ := strings.Cut(fmt.Sprint(bind), ":")
			add(source)
		}
		for _, mount := range list(host["Mounts"]) {
			if mount, _ := mount.(object); mount["Type"] == "bind" {
				source, _ := mount["Source"].(string)
				add(source)
			}
		}
	}
	return out
}

func outcome(output string, err error) error {
	var failed Failed
	if errors.As(err, &failed) {
		return errors.New(cmp.Or(strings.TrimSpace(output), failed.Error()))
	}
	return err
}

func (i *installation) save(ctx context.Context, account string, recipes []Recipe) (string, error) {
	name := time.Now().UTC().Format("20060102-150405.000")
	for _, recipe := range recipes {
		target := map[string]string{roleHost: hostData, roleRedis: redisData}[recipe.Role]
		if target == "" {
			continue
		}
		volume, err := volumeAt(recipe, target)
		if err != nil {
			return "", err
		}
		if err := outcome(i.helper(ctx, "copy", data(volume, false), "--kind", recipe.Role, "--account", account, "--name", name)); err != nil {
			return "", err
		}
	}
	return name, nil
}

func (i *installation) tidy(account string, named []string) error {
	return prune(filepath.Join(i.folder, copiesFolder, account), named)
}

func (i *installation) load(ctx context.Context, account, name string, recipes []Recipe) ([]Recipe, error) {
	folder := filepath.Join(i.folder, copiesFolder, account)
	_, err := os.Stat(filepath.Join(folder, name+"-"+roleRedis))
	// Older data that the owner restores is that of their Host alone.
	accounts := err == nil && slices.ContainsFunc(recipes, func(r Recipe) bool { return r.Role == roleRedis })
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if accounts {
		// The older records can name other Hosts than those that are there, and two Hosts
		// must never work on the same data. The Controller makes new ones.
		names, err := i.accounts()
		if err != nil {
			return nil, err
		}
		for _, name := range append(names, account) {
			hosts, err := i.hosts(ctx, name)
			if err != nil {
				return nil, err
			}
			for _, host := range hosts {
				if err := errors.Join(i.engine.stop(ctx, host, 20*time.Second), i.engine.remove(ctx, host)); err != nil {
					return nil, err
				}
			}
		}
	}
	for _, recipe := range recipes {
		target := map[string]string{roleHost: hostData, roleRedis: redisData}[recipe.Role]
		if target == "" || recipe.Role == roleRedis && !accounts {
			continue
		}
		volume, err := volumeAt(recipe, target)
		if err != nil {
			return nil, err
		}
		if err := outcome(i.helper(ctx, "load", data(volume, true), "--kind", recipe.Role, "--account", account, "--name", name)); err != nil {
			return nil, err
		}
	}
	if accounts {
		recipes = slices.DeleteFunc(slices.Clone(recipes), func(r Recipe) bool { return r.Role == roleHost })
	}
	return recipes, nil
}

// accounts are those that the Controller has made a folder for.
func (i *installation) accounts() ([]string, error) {
	entries, err := os.ReadDir(i.doors)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	var out []string
	for _, entry := range entries {
		if entry.IsDir() && accountName.MatchString(entry.Name()) {
			out = append(out, entry.Name())
		}
	}
	return out, err
}

func (i *installation) hold(account string) error {
	return os.WriteFile(protocol.HoldFile(i.doors, account), nil, 0o600)
}

func (i *installation) release(account string) error {
	if err := os.Remove(protocol.HoldFile(i.doors, account)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// ranked puts what others depend on first.
func ranked(recipes []Recipe, last bool) []Recipe {
	order := []string{roleRedis, roleController, roleHost}
	out := slices.Clone(recipes)
	slices.SortStableFunc(out, func(a, b Recipe) int {
		return cmp.Compare(slices.Index(order, a.Role), slices.Index(order, b.Role))
	})
	if last {
		slices.Reverse(out)
	}
	return out
}

func (i *installation) stop(ctx context.Context, recipes []Recipe) error {
	// The Controller goes before the Host, or it could start the Host again.
	for _, recipe := range ranked(recipes, false) {
		if recipe.Role == roleController {
			if err := i.engine.stop(ctx, recipe.Name, 20*time.Second); err != nil {
				return err
			}
		}
	}
	for _, recipe := range ranked(recipes, true) {
		if err := i.engine.stop(ctx, recipe.Name, 20*time.Second); err != nil {
			return err
		}
	}
	return nil
}

func (i *installation) start(ctx context.Context, account string, version Version, recipes []Recipe) error {
	// Whoever creates a container from now on, the Controller or Compose, takes these.
	mine := protocol.Mine + ":" + account
	if version.ID == Factory {
		if err := i.engine.untag(ctx, mine); err != nil {
			return err
		}
	} else if err := i.engine.tag(ctx, version.Host, protocol.Mine, account); err != nil {
		return err
	}
	host := false
	for _, recipe := range ranked(recipes, false) {
		image := version.Host
		switch recipe.Role {
		case roleHost:
			host = true
		case roleController:
			image = version.Controller
			repository, tag := splitImage(i.controllerName)
			if err := i.engine.tag(ctx, image, repository, tag); err != nil {
				return err
			}
		case roleRedis:
			image, _ = recipe.Create["Image"].(string)
		}
		if err := i.engine.create(ctx, recipe, image, nil); err != nil {
			return fmt.Errorf("%s: %w", recipe.Role, err)
		}
		if err := i.answers(ctx, account, recipe); err != nil {
			return fmt.Errorf("%s: %w", recipe.Role, err)
		}
	}
	if host {
		return nil
	}
	// After a restore of the accounts, only the Controller knows which Host there should be.
	if err := i.release(account); err != nil {
		return err
	}
	return i.controller(ctx, recipes, "host", "start", "--user", account)
}

// controller runs a command of the Controller in its container, with its own settings.
func (i *installation) controller(ctx context.Context, recipes []Recipe, command ...string) error {
	index := slices.IndexFunc(recipes, func(r Recipe) bool { return r.Role == roleController })
	if index < 0 {
		return errors.New("the Controller is not part of this step")
	}
	settings := []string{"--env-file", "/config/deployment.env", "--config", "/runtime.yaml"}
	return outcome(i.engine.inside(ctx, recipes[index].Name, slices.Concat([]string{"controller"}, command, settings)...))
}

func (i *installation) ready(ctx context.Context, account string, recipes []Recipe) error {
	for _, recipe := range ranked(recipes, false) {
		if err := i.answers(ctx, account, recipe); err != nil {
			return fmt.Errorf("%s: %w", recipe.Role, err)
		}
		if recipe.Role == roleController {
			// That it answers says nothing about Redis and Docker.
			if err := i.controller(ctx, recipes, "doctor"); err != nil {
				return fmt.Errorf("the Controller cannot start Hosts: %w", err)
			}
			if err := i.controller(ctx, recipes, "host", "status", "--user", account); err != nil {
				return fmt.Errorf("the Controller cannot read the accounts: %w", err)
			}
		}
	}
	return nil
}

// looks opens what the owner sees first, if the Controller was changed.
func (i *installation) looks(ctx context.Context, recipes []Recipe) error {
	for _, recipe := range recipes {
		if recipe.Role != roleController {
			continue
		}
		container, err := i.engine.container(ctx, recipe.Name)
		if err != nil {
			return err
		}
		network, address := addressOf(container)
		if err := i.engine.opens(ctx, i.project+"-keeper-browser", factoryRepository+roleHost+":"+i.project, network, "http://"+address+":8080/", `type="password"`); err != nil {
			return fmt.Errorf("the sign-in page: %w", err)
		}
	}
	return nil
}

// addressOf is where the other containers of its network reach a container.
func addressOf(container object) (network, address string) {
	settings, _ := container["NetworkSettings"].(object)
	networks, _ := settings["Networks"].(object)
	for name, one := range networks {
		if one, _ := one.(object); address == "" || name < network {
			if found, _ := one["IPAddress"].(string); found != "" {
				network, address = name, found
			}
		}
	}
	return network, address
}

// opens looks at a page in the Chromium of a Host image, and wants to find something on it.
func (e *Engine) opens(ctx context.Context, name, image, network, address, want string) error {
	const script = `cd /tmp && timeout 45 chromium --headless --no-sandbox --disable-gpu --disable-dev-shm-usage --user-data-dir=/tmp/profile \
--timeout=20000 --enable-logging=stderr --dump-dom "$1" >page 2>log; grep -m1 -o '"Uncaught.*' log; grep -c -F "$2" page; true`
	output, err := e.aside(ctx, name, image, network, nil, "sh", "-c", script, "sh", address, want)
	if err != nil {
		return err
	}
	switch lines := strings.Fields(output); {
	case strings.Contains(output, "Uncaught"):
		return fmt.Errorf("a script on it fails: %.300s", strings.TrimSpace(strings.Split(output, "\n")[0]))
	case len(lines) == 0 || lines[len(lines)-1] == "0":
		return errors.New("it does not show what it should")
	}
	return nil
}

var questions = map[string][]string{
	roleHost:       {"sh", "-c", `curl -fsS -m 5 -H "Authorization: Bearer $HOST_API_TOKEN" http://127.0.0.1:8080/readyz`},
	roleController: {"wget", "-q", "-T", "5", "-O", "/dev/null", "http://127.0.0.1:8080/readyz"},
	roleRedis:      {"sh", "-c", "redis-cli ping | grep -q PONG"},
}

// answers waits until a container is ready, and ends early if its program does.
func (i *installation) answers(ctx context.Context, _ string, recipe Recipe) error {
	question := questions[recipe.Role]
	if len(question) == 0 {
		return fmt.Errorf("nobody knows how to ask %s whether it is ready", recipe.Name)
	}
	for {
		_, err := i.engine.inside(ctx, recipe.Name, question...)
		if err == nil {
			return nil
		}
		container, seen := i.engine.container(ctx, recipe.Name)
		if seen == nil {
			if state, _ := container["State"].(object); state["Running"] == false {
				return fmt.Errorf("its program ended with code %v", state["ExitCode"])
			}
		}
		select {
		case <-ctx.Done():
			return errors.Join(errors.New("it did not become ready in time"), err)
		case <-time.After(time.Second):
		}
	}
}

func splitImage(name string) (repository, tag string) {
	if index := strings.LastIndex(name, ":"); index > strings.LastIndex(name, "/") {
		return name[:index], name[index+1:]
	}
	return name, "latest"
}
