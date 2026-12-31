// Package hostload tells how busy the computer is that Kami runs on, from what Linux says about its container.
package hostload

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ErrUnavailable means that this system does not tell.
var ErrUnavailable = errors.New("server_load_unavailable")

type Amount struct {
	Used  uint64 `json:"used"`
	Total uint64 `json:"total"`
}

// Work is one kind of program that runs there.
type Work struct {
	Kind   string `json:"kind"` // browser, agent or kami
	Count  int    `json:"count"`
	Memory uint64 `json:"memory"`
}

type Load struct {
	// State is ok, busy or full. When it is full, everything waits for memory.
	State  string  `json:"state"`
	Memory Amount  `json:"memory"`
	Disk   *Amount `json:"disk,omitempty"`
	// CPU is the share of the processor that is in use, from 0 to 1.
	CPU   float64 `json:"cpu"`
	Cores float64 `json:"cores"`
	Work  []Work  `json:"work"`
}

// Reader keeps the last look at the processor, since only two looks tell how much it does.
type Reader struct {
	Cgroup, Proc, Data string
	// Agents is the folder that the coding agents are installed in.
	Agents string

	mu   sync.Mutex
	at   time.Time
	used uint64
	last *Load
}

const (
	between = 250 * time.Millisecond
	fresh   = 2 * time.Second
	stale   = 30 * time.Second
)

// Read looks again, at most every two seconds however many clients ask.
func (r *Reader) Read() (Load, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.last != nil && time.Since(r.at) < fresh {
		return *r.last, nil
	}
	if r.at.IsZero() || time.Since(r.at) > stale {
		used, err := r.cpuTime()
		if err != nil {
			return Load{}, ErrUnavailable
		}
		r.at, r.used = time.Now(), used
		time.Sleep(between)
	}
	used, err := r.cpuTime()
	if err != nil {
		return Load{}, ErrUnavailable
	}
	now, load := time.Now(), Load{}
	load.Cores = r.cores()
	if passed := now.Sub(r.at).Microseconds(); passed > 0 && load.Cores > 0 && used >= r.used {
		load.CPU = min(1, float64(used-r.used)/float64(passed)/load.Cores)
	}
	r.at, r.used = now, used
	if load.Memory, err = r.memory(); err != nil {
		return Load{}, ErrUnavailable
	}
	if disk, err := diskOf(r.Data); err == nil {
		load.Disk = &disk
	}
	load.Work = r.work()
	load.State = stateOf(load, r.waits("memory"))
	r.last = &load
	return load, nil
}

// stateOf: waits is the share of the last minute in which something waited for memory, in percent.
func stateOf(load Load, waits float64) string {
	memory := 0.0
	if load.Memory.Total > 0 {
		memory = float64(load.Memory.Used) / float64(load.Memory.Total)
	}
	switch {
	case memory >= 0.9 || waits >= 10:
		return "full"
	case memory >= 0.75 || waits >= 3 || load.CPU >= 0.85:
		return "busy"
	}
	return "ok"
}

func (r *Reader) file(name string) (string, error) {
	data, err := os.ReadFile(filepath.Join(r.Cgroup, name))
	return strings.TrimSpace(string(data)), err
}

// value finds "key number" in the lines of a file.
func value(text, key string) (uint64, bool) {
	for line := range strings.Lines(text) {
		if fields := strings.Fields(line); len(fields) > 1 && fields[0] == key {
			number, err := strconv.ParseUint(fields[1], 10, 64)
			return number, err == nil
		}
	}
	return 0, false
}

func (r *Reader) cpuTime() (uint64, error) {
	text, err := r.file("cpu.stat")
	if err != nil {
		return 0, err
	}
	used, ok := value(text, "usage_usec")
	if !ok {
		return 0, ErrUnavailable
	}
	return used, nil
}

func (r *Reader) cores() float64 {
	text, _ := r.file("cpu.max")
	if fields := strings.Fields(text); len(fields) == 2 {
		quota, a := strconv.ParseFloat(fields[0], 64)
		period, b := strconv.ParseFloat(fields[1], 64)
		if a == nil && b == nil && period > 0 {
			return quota / period
		}
	}
	cpus, _ := os.ReadFile(filepath.Join(r.Proc, "cpuinfo"))
	return float64(strings.Count("\n"+string(cpus), "\nprocessor"))
}

// memory leaves out what Linux only keeps of files in case they are read again, and gives back at once.
func (r *Reader) memory() (Amount, error) {
	current, err := r.file("memory.current")
	if err != nil {
		return Amount{}, err
	}
	used, err := strconv.ParseUint(current, 10, 64)
	if err != nil {
		return Amount{}, err
	}
	stat, _ := r.file("memory.stat")
	files, _ := value(stat, "file")
	shared, _ := value(stat, "shmem")
	used -= min(used, files-min(files, shared))
	info, _ := os.ReadFile(filepath.Join(r.Proc, "meminfo"))
	total, _ := value(string(info), "MemTotal:")
	total *= 1024
	if limit, err := r.file("memory.max"); err == nil {
		if most, err := strconv.ParseUint(limit, 10, 64); err == nil && (total == 0 || most < total) {
			total = most
		}
	}
	return Amount{Used: used, Total: total}, nil
}

func (r *Reader) waits(what string) float64 {
	text, _ := r.file(what + ".pressure")
	for line := range strings.Lines(text) {
		for _, field := range strings.Fields(line) {
			if share, ok := strings.CutPrefix(field, "avg60="); ok && strings.HasPrefix(line, "some") {
				number, _ := strconv.ParseFloat(share, 64)
				return number
			}
		}
	}
	return 0
}

// work groups the programs. The memory is what each has for itself: what they share is not counted again and again.
func (r *Reader) work() []Work {
	type program struct {
		kind   string
		parent uint64
		memory uint64
	}
	programs := map[uint64]program{}
	entries, _ := os.ReadDir(r.Proc)
	for _, entry := range entries {
		id, err := strconv.ParseUint(entry.Name(), 10, 64)
		if err != nil {
			continue
		}
		command, err := os.ReadFile(filepath.Join(r.Proc, entry.Name(), "cmdline"))
		if err != nil || len(command) == 0 {
			continue
		}
		status, _ := os.ReadFile(filepath.Join(r.Proc, entry.Name(), "status"))
		own, _ := value(string(status), "RssAnon:")
		parent, _ := value(string(status), "PPid:")
		programs[id] = program{r.kindOf(string(command)), parent, own * 1024}
	}
	work := []Work{}
	for _, kind := range []string{"browser", "agent", "kami"} {
		group := Work{Kind: kind}
		for _, program := range programs {
			if program.kind != kind {
				continue
			}
			group.Memory += program.memory
			// What it started itself is a part of it.
			if programs[program.parent].kind != kind {
				group.Count++
			}
		}
		if group.Count > 0 {
			work = append(work, group)
		}
	}
	return work
}

func (r *Reader) kindOf(command string) string {
	// A browser writes its whole command into one argument.
	first, _, _ := strings.Cut(command, "\x00")
	name, _, _ := strings.Cut(filepath.Base(first), " ")
	switch {
	case strings.HasPrefix(name, "chrom") || strings.HasPrefix(first, "/usr/lib/chromium/"):
		return "browser"
	case r.Agents != "" && strings.HasPrefix(first, r.Agents+"/"):
		return "agent"
	}
	return "kami"
}
