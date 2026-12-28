package keeper

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// trialData is where the helper sees the copy that a trial works on.
const trialData = "/trial"

// try starts a version beside the one that runs, on a copy of the data and without a network,
// so that nothing it does reaches anybody. oneWay says that the version that runs now cannot
// open the copy afterwards.
func (s *Service) try(ctx context.Context, account string, version Version) (oneWay bool, err error) {
	state := s.store.Read()
	a := state.Accounts[account]
	if a == nil {
		return false, errUnknown
	}
	running, _ := a.version(a.Running)
	running = state.resolve(running)
	hosts, err := s.at.hosts(ctx, account)
	if err != nil {
		return false, err
	}
	if len(hosts) != 1 {
		return false, fmt.Errorf("the account has %d Hosts instead of one", len(hosts))
	}
	if err := s.at.room(ctx, account); err != nil {
		return false, err
	}
	name := s.at.project + "-keeper-trial"
	defer s.clearTrial(ctx, name)
	recipe, err := s.at.engine.recipe(ctx, hosts[0])
	if err != nil {
		return false, err
	}
	recipe.Role = roleHost
	if err := s.trialCopy(ctx, recipe, hostData, roleHost, name); err != nil {
		return false, err
	}
	host := trialOf(recipe, name, hostData, name, "none")
	if err := s.starts(ctx, account, host, version.Host); err != nil {
		return false, err
	}
	if err := s.starts(ctx, account, host, running.Host); err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		oneWay = true
	}
	if version.Controller == "" {
		return oneWay, nil
	}
	return oneWay, s.tryController(ctx, account, name, version.Controller)
}

// starts runs an image until it is ready, and ends it as the owner would.
func (s *Service) starts(ctx context.Context, account string, recipe Recipe, image string) error {
	ctx, cancel := context.WithTimeout(ctx, readyTime)
	defer cancel()
	if err := s.at.engine.create(ctx, recipe, image, nil); err != nil {
		return err
	}
	if err := s.at.answers(ctx, account, recipe); err != nil {
		say, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second) // Its time may be over.
		defer cancel()
		text, _ := s.at.engine.stream(say, "GET", "/containers/"+recipe.Name+"/logs", map[string][]string{"stdout": {"1"}, "stderr": {"1"}, "tail": {"15"}}, nil)
		return fmt.Errorf("%w: %s", err, strings.ToValidUTF8(text, ""))
	}
	return s.at.engine.stop(ctx, recipe.Name, 20*time.Second)
}

// tryController opens the sign-in page of a Controller that has a copy of the accounts and
// can reach neither Docker nor anything else.
func (s *Service) tryController(ctx context.Context, account, name, image string) error {
	redis, err := s.recipeOf(ctx, roleRedis)
	if err != nil {
		return err
	}
	controller, err := s.recipeOf(ctx, roleController)
	if err != nil {
		return err
	}
	if err := s.at.engine.call(ctx, "POST", "/networks/create", nil, object{"Name": name, "Internal": true, "Labels": object{"io.kami.component": "keeper-helper"}}, nil); err != nil {
		return err
	}
	if err := s.trialCopy(ctx, redis, redisData, roleRedis, name+"-redis"); err != nil {
		return err
	}
	records, _ := redis.Create["Image"].(string)
	redis = trialOf(redis, name+"-redis", redisData, name+"-redis", name)
	redis.Create["NetworkingConfig"] = object{"EndpointsConfig": object{name: object{"Aliases": []string{roleRedis}}}}
	controller = trialOf(controller, name+"-controller", "", "", name)
	wait, cancel := context.WithTimeout(ctx, readyTime)
	defer cancel()
	for _, one := range []struct {
		recipe Recipe
		image  string
	}{{redis, records}, {controller, image}} {
		if err := s.at.engine.create(wait, one.recipe, one.image, nil); err != nil {
			return err
		}
		if err := s.at.answers(wait, account, one.recipe); err != nil {
			return fmt.Errorf("the part for web and sign-in: %w", err)
		}
	}
	return s.at.looks(ctx, []Recipe{controller})
}

func (s *Service) recipeOf(ctx context.Context, role string) (Recipe, error) {
	id, err := s.at.service(ctx, role)
	if err != nil {
		return Recipe{}, err
	}
	recipe, err := s.at.engine.recipe(ctx, id)
	recipe.Role = role
	return recipe, err
}

// trialOf turns the settings of a container into those of one for a trial: no ports, no
// restarts, no labels by which others would take it for the real one, and of the mounts only
// the copy of the data and files that cannot be changed.
func trialOf(recipe Recipe, name, target, volume, network string) Recipe {
	var create object
	if !clone(recipe.Create, &create) {
		return Recipe{}
	}
	host, _ := create["HostConfig"].(object)
	kept := []any{}
	for _, mount := range list(host["Mounts"]) {
		if mount, _ := mount.(object); mount["ReadOnly"] == true && mount["Type"] == "bind" {
			kept = append(kept, mount)
		}
	}
	if volume != "" {
		kept = append(kept, object{"Type": "volume", "Source": volume, "Target": target})
	}
	host["Mounts"] = kept
	host["Binds"] = slices.DeleteFunc(list(host["Binds"]), func(bind any) bool {
		parts := strings.Split(fmt.Sprint(bind), ":")
		return len(parts) != 3 || !strings.HasPrefix(parts[0], "/") || !slices.Contains(strings.Split(parts[2], ","), "ro") || strings.HasSuffix(parts[0], ".sock")
	})
	host["NetworkMode"], host["PortBindings"], host["PublishAllPorts"], host["RestartPolicy"] = network, object{}, false, object{"Name": "no"}
	create["Labels"], create["NetworkingConfig"] = object{"io.kami.component": "keeper-helper"}, object{}
	delete(create, "ExposedPorts")
	return Recipe{Role: recipe.Role, Name: name, Create: create}
}

// trialCopy copies the data of a running container. Its programs are held only while what
// changed since the first pass is copied, usually for a second or two.
func (s *Service) trialCopy(ctx context.Context, recipe Recipe, target, role, volume string) error {
	source, err := volumeAt(recipe, target)
	if err != nil {
		return err
	}
	pass := func() error {
		mounts := []object{data(source, false), {"Type": "volume", "Source": volume, "Target": trialData}}
		return outcome(s.at.engine.aside(ctx, s.at.project+"-keeper-helper-trial", s.at.image, "", mounts, "/usr/local/bin/keeper", "sync", "--kind", role))
	}
	if err := pass(); err != nil {
		return fmt.Errorf("copy the data: %w", err)
	}
	if err := s.at.engine.pause(ctx, recipe.Name); err != nil {
		return err
	}
	err = pass()
	// Whatever happened, Kami goes on.
	wake, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	if err := errors.Join(err, s.at.engine.unpause(wake, recipe.Name)); err != nil {
		return fmt.Errorf("copy the data: %w", err)
	}
	return nil
}

// clearTrial removes what a trial left.
func (s *Service) clearTrial(ctx context.Context, name string) {
	s.discard(ctx, name, name+"-controller", name+"-redis", s.at.project+"-keeper-helper-trial")
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	for _, volume := range []string{name, name + "-redis"} {
		_ = s.at.engine.removeVolume(ctx, volume)
	}
	_ = s.at.engine.call(ctx, "DELETE", "/networks/"+name, nil, nil, nil)
}

// awake ends what a crash of this service left: a trial, and programs that it held.
func (s *Service) awake(ctx context.Context) error {
	s.clearTrial(ctx, s.at.project+"-keeper-trial")
	s.discard(ctx, s.at.project+"-keeper-check", s.at.project+"-keeper-release")
	names := []string{}
	if redis, err := s.at.service(ctx, roleRedis); err == nil {
		names = append(names, redis)
	}
	for account := range s.store.Read().Accounts {
		hosts, err := s.at.hosts(ctx, account)
		if err != nil {
			return err
		}
		names = append(names, hosts...)
	}
	for _, name := range names {
		container, err := s.at.engine.container(ctx, name)
		if err != nil {
			return err
		}
		if state, _ := container["State"].(object); state["Paused"] == true {
			if err := s.at.engine.unpause(ctx, name); err != nil {
				return err
			}
		}
	}
	return nil
}
