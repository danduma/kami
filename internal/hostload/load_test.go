package hostload

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func write(t *testing.T, folder string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		path := filepath.Join(folder, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLoadCountsProgramsAndLeavesOutFilesThatAreOnlyKept(t *testing.T) {
	cgroup, proc := t.TempDir(), t.TempDir()
	write(t, cgroup, map[string]string{
		"cpu.stat": "usage_usec 1000\nuser_usec 900\n", "cpu.max": "400000 100000\n",
		"memory.current": "5000000000\n", "memory.max": "5660213248\n", "memory.stat": "anon 4000000000\nfile 900000000\nshmem 400000000\n",
		"memory.pressure": "some avg10=4.94 avg60=0.50 avg300=3.45 total=1\nfull avg10=2.18 avg60=4.99 avg300=1.64 total=5\n",
	})
	process := func(id, parent, command, memory string) {
		write(t, proc, map[string]string{id + "/cmdline": command, id + "/status": "Name:\tx\nPPid:\t" + parent + "\nRssAnon:\t   " + memory + " kB\n"})
	}
	write(t, proc, map[string]string{"meminfo": "MemTotal:        6051840 kB\n"})
	process("1", "0", "/kami/host\x00", "1000")
	process("10", "1", "/usr/lib/chromium/chromium --headless", "100")
	process("11", "10", "/usr/lib/chromium/chromium --type=renderer", "200")
	process("12", "1", "/usr/lib/chromium/chromium\x00--headless", "300")
	process("20", "1", "/agents/codex/bin/codex\x00-c", "50")
	process("21", "20", "/agents/codex/bin/codex-code-mode\x00", "70")
	process("22", "20", "/bin/sh\x00-c", "5")
	reader := &Reader{Cgroup: cgroup, Proc: proc, Data: cgroup, Agents: "/agents"}
	load, err := reader.Read()
	if err != nil {
		t.Fatal(err)
	}
	if load.Memory != (Amount{Used: 4_500_000_000, Total: 5_660_213_248}) || load.Cores != 4 || load.CPU != 0 || load.State != "busy" {
		t.Fatalf("%+v", load)
	}
	want := []Work{{"browser", 2, 600 * 1024}, {"agent", 1, 120 * 1024}, {"kami", 2, 1005 * 1024}}
	if len(load.Work) != len(want) {
		t.Fatalf("%+v", load.Work)
	}
	for i := range want {
		if load.Work[i] != want[i] {
			t.Fatalf("%+v", load.Work)
		}
	}
	// Asked again at once, it gives the same answer.
	write(t, cgroup, map[string]string{"memory.current": "1\n"})
	if again, _ := reader.Read(); again.Memory != load.Memory {
		t.Fatalf("%+v", again)
	}
}

func TestLoadStates(t *testing.T) {
	of := func(used uint64, cpu, waits float64) string {
		return stateOf(Load{Memory: Amount{used, 100}, CPU: cpu}, waits)
	}
	for want, got := range map[string]string{"ok": of(50, 0.2, 0), "busy": of(50, 0.9, 0), "full": of(94, 0.2, 0)} {
		if want != got {
			t.Fatal(want, got)
		}
	}
	if of(50, 0.2, 12) != "full" || of(80, 0, 0) != "busy" {
		t.Fatal("memory")
	}
}

func TestASystemWithoutControlGroupsSaysSo(t *testing.T) {
	if _, err := (&Reader{Cgroup: t.TempDir(), Proc: t.TempDir()}).Read(); !errors.Is(err, ErrUnavailable) {
		t.Fatal(err)
	}
}
