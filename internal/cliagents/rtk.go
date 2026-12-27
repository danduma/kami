package cliagents

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// RTK (github.com/rtk-ai/rtk) condenses the output of Git, search, build and test
// commands before an agent reads it. The Host image puts it in /usr/local/bin. Every
// part of it is optional: without the program, commands run as they are.

// rtkVariables keep the optional telemetry off, which RTK sends only after consent
// anyway, and its notice about a missing hook out of the output of CLIs without one.
var rtkVariables = []string{"RTK_TELEMETRY_DISABLED=1", "RTK_SUPPRESS_HOOK_WARNING=1"}

// rtkInImage is where the Host image installs RTK.
const rtkInImage = "/usr/local/bin/rtk"

// findRTK returns the RTK program, or "" if there is none that runs.
var findRTK = sync.OnceValue(func() string {
	candidates := []string{rtkInImage}
	if found, err := exec.LookPath("rtk"); err == nil {
		if absolute, err := filepath.Abs(found); err == nil {
			candidates = append([]string{absolute}, candidates...)
		}
	}
	for _, program := range candidates {
		if runs(program) {
			return program
		}
	}
	return ""
})

// runs asks the program for its version; findRTK does so once. A processor without
// the instructions it was built for, or another program by that name, fails here.
func runs(program string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, program, "--version")
	command.Env = append([]string{"PATH=/usr/bin:/bin"}, rtkVariables...)
	output, err := command.Output()
	if err != nil || !strings.HasPrefix(string(output), "rtk ") {
		if !errors.Is(err, fs.ErrNotExist) {
			slog.Warn("RTK cannot run, so command output stays as it is", "program", program, "error", err, "output", strings.TrimSpace(string(output)))
		}
		return false
	}
	return true
}

// kamiWrites opens the files that Kami owns. While it stays the first line, Kami
// replaces the file; someone who removes it keeps their own.
const kamiWrites = "Kami writes this file and replaces it while this line stays."

// rtkConfig is RTK's own settings, in the lasting home where all CLIs look.
const rtkConfig = "# " + kamiWrites + `
[telemetry]
enabled = false

[hooks]
suppress_hook_warning = true
# go vet hides errors that are not findings, such as a package that does not load.
exclude_commands = ["go vet"]
`

// rtkInstructions are for CLIs whose hooks RTK cannot use here. The commands are
// written out, and only output meant for the agent goes through RTK.
const rtkInstructions = "<!-- " + kamiWrites + ` -->
# Command output

Prefix Git, search, build and test commands whose output you read yourself with ` + "`rtk`" + `, such as ` + "`rtk git status`, `rtk git diff`, `rtk rg PATTERN`, `rtk go test ./...` and `rtk pytest`" + `. Its output is condensed and keeps the command's exit status. Run commands plainly when a program reads their output: pipes, redirects, patches and machine-readable formats. When condensed output names ` + "`rtk recall ID`" + `, run that for the rest instead of running the command again. If ` + "`rtk`" + ` is missing, run the plain command.
`

// rtkHook is the command that Claude Code runs before each shell command. RTK
// changes the command only when it has a filter for it, and never for a redirect,
// a substitution or a pipe into another program.
const rtkHook = "rtk hook claude"

// openRTK makes RTK reachable for one process and sets up the CLI's way of using
// it. A failure costs only the condensed output, so it is logged, not returned.
func openRTK(variables *variableList, spec Spec, account, home string) {
	variables.set(rtkVariables...)
	program := findRTK()
	if program != "" {
		variables.set("PATH=" + withFolder(variables.get("PATH"), filepath.Dir(program)))
		if err := writeOwned(home, ".config/rtk/config.toml", rtkConfig); err != nil {
			slog.Warn("prepare the settings of RTK", "error", err)
		}
	}
	var err error
	switch spec.ID {
	case Claude:
		err = setClaudeHook(account, program != "")
	case Codex:
		err = setInstructions(account, "AGENTS.md", program != "")
	case OpenCode:
		err = setInstructions(account, ".config/opencode/AGENTS.md", program != "")
	}
	if err != nil {
		slog.Warn("set up RTK", "cli", spec.ID, "error", err)
	}
}

// withFolder adds folder to the end of a PATH that does not name it.
func withFolder(list, folder string) string {
	if list == "" {
		return folder + string(os.PathListSeparator) + "/usr/bin:/bin"
	}
	if slices.Contains(filepath.SplitList(list), folder) {
		return list
	}
	return list + string(os.PathListSeparator) + folder
}

func (v variableList) get(name string) string {
	for _, entry := range v {
		if value, found := strings.CutPrefix(entry, name+"="); found {
			return value
		}
	}
	return ""
}

// writeOwned writes content to name in folder, unless someone else's file is there.
func writeOwned(folder, name, content string) error {
	root, err := os.OpenRoot(folder)
	if err != nil {
		return err
	}
	defer root.Close()
	current, err := root.ReadFile(name)
	if err == nil && (string(current) == content || !ownedByKami(current)) {
		return nil
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := makeFolder(root, path.Dir(name)); err != nil {
		return err
	}
	return replace(root, name, []byte(content))
}

// removeOwned removes name from folder if Kami wrote it.
func removeOwned(folder, name string) error {
	root, err := os.OpenRoot(folder)
	if err != nil {
		return err
	}
	defer root.Close()
	current, err := root.ReadFile(name)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && !ownedByKami(current)) {
		return nil
	}
	if err != nil {
		return err
	}
	return root.Remove(name)
}

func ownedByKami(content []byte) bool {
	first, _, _ := bytes.Cut(content, []byte("\n"))
	return bytes.Contains(first, []byte(kamiWrites))
}

func replace(root *os.Root, name string, content []byte) error {
	next := name + ".new"
	if err := root.WriteFile(next, content, 0o600); err != nil {
		return err
	}
	return root.Rename(next, name)
}

func setInstructions(account, name string, installed bool) error {
	if installed {
		return writeOwned(account, name, rtkInstructions)
	}
	return removeOwned(account, name)
}

// setClaudeHook adds RTK's hook to the account's settings, or takes it out when the
// program is missing. Everything else in the settings stays.
func setClaudeHook(account string, installed bool) error {
	root, err := os.OpenRoot(account)
	if err != nil {
		return err
	}
	defer root.Close()
	const name = "settings.json"
	settings := map[string]any{}
	current, err := root.ReadFile(name)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		if !installed {
			return nil
		}
	case err != nil:
		return err
	default:
		if err := json.Unmarshal(current, &settings); err != nil || settings == nil {
			return errors.New("Claude Code's settings are not a JSON object, so RTK's hook was left out")
		}
	}
	if !changeHook(settings, installed) {
		return nil
	}
	content, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	return replace(root, name, append(content, '\n'))
}

// changeHook puts RTK's hook into the PreToolUse hooks for Bash, or takes it out.
// It reports whether anything changed.
func changeHook(settings map[string]any, installed bool) bool {
	hooks, isMap := settings["hooks"].(map[string]any)
	groups, isList := hooks["PreToolUse"].([]any)
	if (settings["hooks"] != nil && !isMap) || (hooks["PreToolUse"] != nil && !isList) {
		return false // not in a shape that Kami knows; Claude Code will say so
	}
	present := false
	kept := make([]any, 0, len(groups))
	for _, group := range groups {
		object, ok := group.(map[string]any)
		list, _ := object["hooks"].([]any)
		if !ok || list == nil {
			kept = append(kept, group)
			continue
		}
		others := slices.DeleteFunc(slices.Clone(list), func(hook any) bool {
			entry, _ := hook.(map[string]any)
			return entry["command"] == rtkHook
		})
		if len(others) == len(list) {
			kept = append(kept, group)
			continue
		}
		present = true
		if installed {
			kept = append(kept, group)
		} else if len(others) > 0 {
			object["hooks"] = others
			kept = append(kept, object)
		}
	}
	if present == installed {
		return false
	}
	if installed {
		kept = append(kept, map[string]any{"matcher": "Bash", "hooks": []any{map[string]any{"type": "command", "command": rtkHook}}})
	}
	if hooks == nil {
		hooks = map[string]any{}
	}
	if len(kept) > 0 {
		hooks["PreToolUse"] = kept
	} else {
		delete(hooks, "PreToolUse")
	}
	if len(hooks) > 0 {
		settings["hooks"] = hooks
	} else {
		delete(settings, "hooks")
	}
	return true
}
