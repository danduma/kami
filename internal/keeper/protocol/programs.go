package protocol

import "time"

// PortHere stands in variables and files for the port at which the owner opens the program.
const PortHere = "{{port}}"

// Program is an open-source program that runs beside Kami, such as a CRM. The Host says what it
// is made of, and the service decides what it may do: it gets its own network and volumes, and
// nothing else of the computer.
type Program struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version string `json:"version"`
	// Parts are its containers, in the order in which they start.
	Parts []Part `json:"parts"`
	// Door is where people and Kami open it.
	Door Door `json:"door"`
	// Memory and Disk are what it takes, in bytes, with its images.
	Memory int64  `json:"memory"`
	Disk   uint64 `json:"disk"`
}

type Part struct {
	Name string `json:"name"` // The others reach it by this name.
	// Image names its content: repository@sha256:…
	Image   string            `json:"image"`
	Command []string          `json:"command,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	// Volumes are the folders that stay, by the name of the volume. Parts can share one.
	Volumes map[string]string `json:"volumes,omitempty"`
	Files   map[string]string `json:"files,omitempty"` // Text by path, written before it starts.
	Memory  int64             `json:"memory"`
	// Ready is a command that succeeds once the next part can start.
	Ready []string `json:"ready,omitempty"`
}

type Door struct {
	Part string `json:"part"`
	Port int    `json:"port"`
	Path string `json:"path"` // answers below 500 when the program is ready
}

// The states of a program.
const (
	ProgramFetching = "fetching"
	ProgramStarting = "starting"
	ProgramRunning  = "running"
	ProgramStopped  = "stopped"
	ProgramCopying  = "copying"
	ProgramUpdating = "updating"
	ProgramLoading  = "loading" // an older copy is put in place of the data
	ProgramRemoving = "removing"
	ProgramFailed   = "failed" // Problem says why
)

// Running is a program as it is now.
type Running struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version string `json:"version"`
	State   string `json:"state"`
	Problem string `json:"problem,omitempty"`
	// Port is where the owner opens it, on the address of Kami. Local says that only this
	// computer reaches it.
	Port  int       `json:"port,omitempty"`
	Local bool      `json:"local,omitempty"`
	Since time.Time `json:"since"`
	// Address is where Kami's Host reaches it.
	Address string `json:"address"`
	Disk    int64  `json:"disk,omitempty"` // of its data
}

// Programs are those of one account, and the room for more.
type Programs struct {
	Programs []Running `json:"programs"`
	Local    bool      `json:"local"`   // Programs are published for this computer alone, as Kami is.
	Free     uint64    `json:"free"`    // on Docker's disk
	Reserve  uint64    `json:"reserve"` // which Kami keeps for its own data
	Memory   int64     `json:"memory"`  // of Docker, in all
	Used     int64     `json:"used"`    // that programs and Kami were given or use
}
