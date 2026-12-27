package cliagents

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// withRTK makes findRTK return a stand-in program, or none when folder is "".
func withRTK(t *testing.T, folder string) string {
	t.Helper()
	previous := findRTK
	t.Cleanup(func() { findRTK = previous })
	if folder == "" {
		findRTK = func() string { return "" }
		return ""
	}
	program := filepath.Join(folder, "rtk")
	if err := os.WriteFile(program, []byte("#!/bin/sh\necho rtk 1.4.0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	findRTK = func() string { return program }
	return program
}

func claudeHooks(t *testing.T, account string) []string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(account, "settings.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var settings struct {
		Hooks map[string][]struct {
			Matcher string `json:"matcher"`
			Hooks   []struct {
				Command string `json:"command"`
			} `json:"hooks"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatalf("settings.json: %v\n%s", err, data)
	}
	var commands []string
	for _, group := range settings.Hooks["PreToolUse"] {
		for _, hook := range group.Hooks {
			commands = append(commands, group.Matcher+": "+hook.Command)
		}
	}
	return commands
}

func TestRTKFolderIsOnThePathOfEveryCLI(t *testing.T) {
	e, root := environments(t)
	folder := t.TempDir()
	withRTK(t, folder)
	for _, spec := range Specs() {
		environment := open(t, e, ownerSession(root, NewAccount(spec.ID, "one", SignedIn)))
		path := filepath.SplitList(environment.Variable("PATH"))
		if !slices.Contains(path, folder) {
			t.Errorf("%s: PATH %v lacks %s", spec.ID, path, folder)
		}
		// The owner's own programs still come first.
		if path[0] != filepath.Join(root, "home", ".local", "bin") {
			t.Errorf("%s: PATH starts with %s", spec.ID, path[0])
		}
	}
	// A folder already named is not named twice.
	if got := withFolder("/usr/local/bin:/usr/bin", "/usr/local/bin"); got != "/usr/local/bin:/usr/bin" {
		t.Errorf("PATH became %s", got)
	}
}

func TestRTKMissingLeavesWorkUsable(t *testing.T) {
	e, root := environments(t)
	withRTK(t, "")
	for _, spec := range Specs() {
		account := NewAccount(spec.ID, "one", SignedIn)
		environment := open(t, e, ownerSession(root, account))
		if environment.Binary == "" || environment.Variable("HOME") == "" {
			t.Errorf("%s: no usable environment without RTK", spec.ID)
		}
		if got, want := environment.Variable("PATH"), filepath.Join(root, "home")+"/.local/bin:/usr/bin:/bin"; got != want {
			t.Errorf("%s: PATH is %s, want the home's %s", spec.ID, got, want)
		}
		if hooks := claudeHooks(t, environment.Private); len(hooks) > 0 {
			t.Errorf("%s: hooks without RTK: %v", spec.ID, hooks)
		}
		for _, name := range []string{"AGENTS.md", ".config/opencode/AGENTS.md"} {
			if _, err := os.Stat(filepath.Join(environment.Private, name)); err == nil {
				t.Errorf("%s: %s asks for RTK, which is missing", spec.ID, name)
			}
		}
	}
	if _, err := os.Stat(filepath.Join(root, "home", ".config", "rtk")); err == nil {
		t.Error("RTK settings were written without RTK")
	}
}

func TestRTKHookJoinsClaudeSettingsAndLeavesWithTheProgram(t *testing.T) {
	e, root := environments(t)
	folder := t.TempDir()
	withRTK(t, folder)
	account := NewAccount(Claude, "one", SignedIn)
	private := e.Folders.Account(account)
	if err := os.MkdirAll(private, 0o700); err != nil {
		t.Fatal(err)
	}
	owners := `{"theme":"dark","hooks":{"PreToolUse":[{"matcher":"Edit","hooks":[{"type":"command","command":"./check"}]}],"Stop":[{"hooks":[{"type":"command","command":"./done"}]}]}}`
	if err := os.WriteFile(filepath.Join(private, "settings.json"), []byte(owners), 0o600); err != nil {
		t.Fatal(err)
	}
	for range 2 { // every process opens it again
		open(t, e, ownerSession(root, account))
	}
	if got, want := claudeHooks(t, private), []string{"Edit: ./check", "Bash: rtk hook claude"}; !slices.Equal(got, want) {
		t.Errorf("hooks are %v, want %v", got, want)
	}
	data, _ := os.ReadFile(filepath.Join(private, "settings.json"))
	if !strings.Contains(string(data), `"theme": "dark"`) || !strings.Contains(string(data), "./done") {
		t.Errorf("the owner's settings were lost:\n%s", data)
	}

	withRTK(t, "")
	open(t, e, ownerSession(root, account))
	if got, want := claudeHooks(t, private), []string{"Edit: ./check"}; !slices.Equal(got, want) {
		t.Errorf("without RTK the hooks are %v, want %v", got, want)
	}
	data, _ = os.ReadFile(filepath.Join(private, "settings.json"))
	if !strings.Contains(string(data), "./done") {
		t.Errorf("the owner's other hooks were lost:\n%s", data)
	}

	// Settings that Kami cannot read are left alone, and the session still opens.
	if err := os.WriteFile(filepath.Join(private, "settings.json"), []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	withRTK(t, folder)
	open(t, e, ownerSession(root, account))
	if data, _ := os.ReadFile(filepath.Join(private, "settings.json")); string(data) != "{broken" {
		t.Errorf("unreadable settings were replaced with %s", data)
	}
}

func TestRTKInstructionsForCLIsWithoutItsHook(t *testing.T) {
	e, root := environments(t)
	withRTK(t, t.TempDir())
	for _, test := range []struct {
		cli  CLI
		file string
	}{{Codex, "AGENTS.md"}, {OpenCode, ".config/opencode/AGENTS.md"}} {
		account := NewAccount(test.cli, "one", SignedIn)
		environment := open(t, e, ownerSession(root, account))
		data, err := os.ReadFile(filepath.Join(environment.Private, test.file))
		if err != nil {
			t.Fatalf("%s: %v", test.cli, err)
		}
		for _, want := range []string{"rtk git status", "rtk recall", "Run commands plainly when a program reads their output", "If `rtk` is missing, run the plain command"} {
			if !strings.Contains(string(data), want) {
				t.Errorf("%s: instructions lack %q", test.cli, want)
			}
		}
		// The owner's own file stays.
		own := filepath.Join(environment.Private, test.file)
		if err := os.WriteFile(own, []byte("my rules\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		open(t, e, ownerSession(root, account))
		if data, _ := os.ReadFile(own); string(data) != "my rules\n" {
			t.Errorf("%s: the owner's instructions became %q", test.cli, data)
		}
	}
	// Removing Kami's line hands the file over; without RTK Kami's own file goes.
	account := NewAccount(Codex, "two", SignedIn)
	environment := open(t, e, ownerSession(root, account))
	withRTK(t, "")
	open(t, e, ownerSession(root, account))
	if _, err := os.Stat(filepath.Join(environment.Private, "AGENTS.md")); !os.IsNotExist(err) {
		t.Errorf("Kami's RTK instructions stayed after RTK went: %v", err)
	}
}

func TestRTKTelemetryIsOff(t *testing.T) {
	e, root := environments(t)
	withRTK(t, t.TempDir())
	for _, spec := range Specs() {
		environment := open(t, e, ownerSession(root, NewAccount(spec.ID, "one", SignedIn)))
		if environment.Variable("RTK_TELEMETRY_DISABLED") != "1" {
			t.Errorf("%s: RTK telemetry is not disabled", spec.ID)
		}
	}
	data, err := os.ReadFile(filepath.Join(root, "home", ".config", "rtk", "config.toml"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"[telemetry]\nenabled = false", `exclude_commands = ["go vet"]`} {
		if !strings.Contains(string(data), want) {
			t.Errorf("RTK's settings lack %q:\n%s", want, data)
		}
	}
	// agy and OpenCode find it through their view of the home.
	if _, err := os.Stat(filepath.Join(e.Folders.Session("s1"), "home", ".config", "rtk", "config.toml")); err != nil {
		t.Errorf("the view of the home lacks RTK's settings: %v", err)
	}
	dockerfile, err := os.ReadFile("../../build/Dockerfile.host")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(dockerfile), "ENV RTK_TELEMETRY_DISABLED=1") {
		t.Error("the Host image does not disable RTK telemetry")
	}
}

// The image installs exactly the artifacts that the lock names, for each architecture.
func TestRTKImagePinsTheLockedArtifacts(t *testing.T) {
	lockData, err := os.ReadFile("../../build/dependencies.lock.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var lock struct {
		RTK struct {
			Version   string `yaml:"version"`
			License   string `yaml:"license"`
			Artifacts map[string]struct {
				URL    string `yaml:"url"`
				SHA256 string `yaml:"sha256"`
			} `yaml:"artifacts"`
		} `yaml:"rtk"`
	}
	if err := yaml.Unmarshal(lockData, &lock); err != nil {
		t.Fatal(err)
	}
	dockerfile, err := os.ReadFile("../../build/Dockerfile.host")
	if err != nil {
		t.Fatal(err)
	}
	if lock.RTK.License != "Apache-2.0" || len(lock.RTK.Artifacts) != 2 {
		t.Fatalf("unexpected lock entry: %+v", lock.RTK)
	}
	for _, arch := range []string{"amd64", "arm64"} {
		artifact := lock.RTK.Artifacts[arch]
		if !strings.Contains(artifact.URL, "/v"+lock.RTK.Version+"/rtk-oss-") {
			t.Errorf("%s: %s is not the Apache-2.0 edition of %s", arch, artifact.URL, lock.RTK.Version)
		}
		want := "FROM scratch AS rtk-" + arch + "\nADD --checksum=sha256:" + artifact.SHA256 + " \\\n    " + artifact.URL + " /rtk.tar.gz"
		if !strings.Contains(string(dockerfile), want) {
			t.Errorf("the image does not install the locked %s artifact:\n%s", arch, want)
		}
	}
	smoke, err := os.ReadFile("../../scripts/smoke-image.sh")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(smoke), `rtk --version | grep -qx "rtk `+lock.RTK.Version+`"`) {
		t.Error("the image smoke test does not check the installed RTK version")
	}
	notices, err := os.ReadFile("../../THIRD_PARTY_NOTICES.md")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(notices), "## RTK") || !strings.Contains(string(notices), "Copyright 2026 RTK AI Labs") {
		t.Error("THIRD_PARTY_NOTICES.md lacks RTK's license notice")
	}
}

// With a real RTK, set KAMI_TEST_RTK or put it on PATH, the hook rewrites what it
// can condense and leaves pipes, redirects and other commands alone.
func TestRTKHookRewritesOnlyWhatTheAgentReads(t *testing.T) {
	program := os.Getenv("KAMI_TEST_RTK")
	if program == "" {
		program, _ = exec.LookPath("rtk")
	}
	if program == "" {
		t.Skip("RTK is not installed")
	}
	version, err := exec.Command(program, "--version").Output()
	if err != nil || !strings.HasPrefix(string(version), "rtk ") {
		t.Fatalf("%s is not RTK: %q %v", program, version, err)
	}
	home := t.TempDir()
	for command, want := range map[string]string{
		"git status":              "rtk git status",
		"go test ./...":           "rtk go test ./...",
		"git diff | git apply -R": "",
		"git diff > change.patch": "",
		"echo hello":              "",
	} {
		hook := exec.Command(program, "hook", "claude")
		hook.Env = []string{"HOME=" + home, "CLAUDE_CONFIG_DIR=" + home, "PATH=" + filepath.Dir(program) + ":/usr/bin:/bin", "RTK_TELEMETRY_DISABLED=1"}
		input, _ := json.Marshal(map[string]any{"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": map[string]string{"command": command}})
		hook.Stdin = strings.NewReader(string(input))
		output, err := hook.Output()
		if err != nil {
			t.Fatalf("%s: %v", command, err)
		}
		var answer struct {
			Specific struct {
				Decision string            `json:"permissionDecision"`
				Input    map[string]string `json:"updatedInput"`
			} `json:"hookSpecificOutput"`
		}
		if len(output) > 0 {
			if err := json.Unmarshal(output, &answer); err != nil {
				t.Fatalf("%s: %v: %s", command, err, output)
			}
		}
		if got := answer.Specific.Input["command"]; got != want {
			t.Errorf("%q became %q, want %q", command, got, want)
		}
		// Kami's own permissions decide; the hook must not ask or allow by itself.
		if answer.Specific.Decision != "" {
			t.Errorf("%q: the hook decided %q", command, answer.Specific.Decision)
		}
	}
}

func TestRTKThatCannotRunCountsAsMissing(t *testing.T) {
	folder := t.TempDir()
	for script, want := range map[string]bool{
		"echo rtk 1.4.0":           true,
		"kill -ILL $$":             false, // a processor without the instructions it needs
		"echo 'Rust Type Kit 0.3'": false, // another program by the same name
	} {
		program := filepath.Join(folder, "rtk")
		if err := os.WriteFile(program, []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		if got := runs(program); got != want {
			t.Errorf("%q: runs is %v", script, got)
		}
	}
	if runs(filepath.Join(folder, "none")) {
		t.Error("a missing program runs")
	}
}

// In the Host image, Kami finds the RTK that the image installed.
func TestRTKFoundInTheImage(t *testing.T) {
	if _, err := os.Stat(rtkInImage); err != nil {
		t.Skip("not in the Host image")
	}
	if got := findRTK(); got == "" {
		t.Fatalf("%s is installed but not found", rtkInImage)
	}
}
