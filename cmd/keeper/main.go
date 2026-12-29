// Command keeper is the recovery service of a Kami installation. See internal/keeper.
package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"kami/internal/config"
	"kami/internal/keeper"
	"kami/internal/keeper/protocol"
)

const usage = `usage:
  keeper serve                         run the service
  keeper status  --user NAME           the versions of an account
  keeper owner   --user NAME           who may change the part that all accounts share
  keeper install --user NAME --version ID
  keeper keep    --user NAME --version ID
  keeper back    --user NAME           return from a version that nobody kept yet
  keeper choose  --user NAME --version ID   go to a version that was there before
  keeper restore --user NAME --copy NAME    put an older copy in the place of the data
  keeper code                          the code for the recovery page
  keeper add     --user NAME --version ID [--title TEXT] [--host IMAGE] [--controller IMAGE]`

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	if len(os.Args) < 2 {
		return errors.New(usage)
	}
	command := os.Args[1]
	flags := flag.NewFlagSet("keeper "+command, flag.ContinueOnError)
	user, version, title := flags.String("user", "", "account"), flags.String("version", "", "version"), flags.String("title", "", "what is new in it")
	host, controller := flags.String("host", "", "Host image"), flags.String("controller", "", "Controller image")
	older := flags.String("copy", "", "copy of the data")
	kind, account, name := flags.String("kind", "", ""), flags.String("account", "", ""), flags.String("name", "", "")
	beside := flags.Uint64("beside", 0, "")
	envFile, configFile := flags.String("env-file", "/config/deployment.env", "deployment environment file"), flags.String("config", "/runtime.yaml", "tuning file")
	doors := flags.String("doors", "/run/kami-keeper", "folder shared with the Controller")
	if err := flags.Parse(os.Args[2:]); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	switch command {
	case "serve":
		c, err := config.Load(*configFile, *envFile)
		if err != nil {
			return err
		}
		if c.Runtime.Provider != "docker" { // Compose would start it again if it ended.
			slog.Info("the recovery service has nothing to do, because Hosts do not run on this Docker", "runtime", c.Runtime.Provider)
			<-ctx.Done()
			return nil
		}
		service, err := keeper.Open(ctx, *doors, c.Runtime.Image)
		if err != nil {
			return err
		}
		return service.Run(ctx)
	case "room", "copy", "load", "sync", "reach":
		return keeper.Help(ctx, command, *kind, *account, *name, *beside)
	case "code":
		return ask(ctx, http.MethodGet, "/code", nil)
	case "status", "owner", "install", "keep", "back", "choose", "restore":
		if *user == "" {
			return errors.New(usage)
		}
		method := http.MethodPost
		if command == "status" {
			method = http.MethodGet
		}
		return ask(ctx, method, "/"+*user+"/"+command, protocol.Choice{Version: cmp.Or(*version, *older)})
	case "add":
		return ask(ctx, http.MethodPost, "/"+*user+"/versions", keeper.Version{ID: *version, Title: *title, Host: *host, Controller: *controller})
	}
	return errors.New(usage)
}

// ask gives a command to the running service, which does one thing at a time.
func ask(ctx context.Context, method, path string, body any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://keeper"+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	client := http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", keeper.AdminSocket)
	}}}
	response, err := client.Do(request)
	if err != nil {
		return fmt.Errorf("the recovery service does not run: %w", err)
	}
	defer response.Body.Close()
	answer, err := io.ReadAll(response.Body)
	if err != nil {
		return err
	}
	if response.StatusCode >= 300 {
		return errors.New(strings.TrimSpace(string(answer)))
	}
	if len(answer) > 0 {
		fmt.Print(string(answer))
	}
	return nil
}
