// Package protocol is what a Host and the recovery service say to each other. It has no
// other dependencies, because the two can be of different versions.
package protocol

import (
	"path/filepath"
	"time"
)

// Version of the protocol. An image names the one that it needs in the label Label.
const (
	Version = "1"
	Label   = "io.kami.keeper-protocol"
)

// The files in the folder that an account's Host shares with the service.
const (
	Socket = "keeper.sock"
	Token  = "token"
)

// Mine is the repository whose tag, the name of an account, is the Host image to use for it.
// Without such an image, the account uses that of the installation.
const Mine = "kami-mine/host"

// HoldFile keeps the Controller from starting an account's Host, for example while its data
// is copied. A Host cannot reach it, because it sees only its own folder, and the name
// cannot be that of an account.
func HoldFile(folder, account string) string { return filepath.Join(folder, ".hold-"+account) }

// RecoveredFile is where scripts/recover.sh says which version it started for an account:
// "factory" or "last".
func RecoveredFile(folder, account string) string {
	return filepath.Join(folder, ".recovered-"+account)
}

// Status is what the owner can see of the versions of their Kami.
type Status struct {
	Protocol string `json:"protocol"`
	Running  string `json:"running"`
	Kept     string `json:"kept"`
	// Revision is the commit of the release, and empty if its image does not name one.
	Revision string `json:"revision,omitempty"`
	// Shared says whether this account may change the Controller too.
	Shared bool `json:"shared"`
	// Code opens the recovery page, for the owner of the installation.
	Code     string    `json:"code,omitempty"`
	Versions []Release `json:"versions"`
	Waiting  *Waiting  `json:"waiting,omitempty"`
	Phase    string    `json:"phase,omitempty"` // of a switch under way
	// Release names the images that the installation came with. It changes with an update.
	Release string `json:"release,omitempty"`
	// Published says that newer releases can be looked for, and Newer is one that was found.
	Published bool       `json:"published,omitempty"`
	Newer     *Newer     `json:"newer,omitempty"`
	Looked    *time.Time `json:"looked,omitempty"`
	// Build is the version that is being made for this account, or was made last.
	Build  *Build  `json:"build,omitempty"`
	Events []Event `json:"events"`
	// Room is nothing from a service that does not know it.
	Room *Room `json:"room,omitempty"`
}

// Room is the space on Docker's disk in bytes. Needed is what the next change takes, and does
// not count the copies of the account's data.
type Room struct {
	Free   uint64 `json:"free"`
	Needed uint64 `json:"needed"`
}

// The states of a Build.
const (
	BuildChecking = "checking"
	BuildBuilding = "building"
	BuildTrying   = "trying"
	BuildReady    = "ready"  // the version can be installed
	BuildFound    = "found"  // checks fail that do not fail in the release, and nothing was built
	BuildFailed   = "failed" // Error says why
)

// Build tells how far a version is. It is forgotten when the service starts again, and the
// Host then sends the version once more.
type Build struct {
	Version string `json:"version"`
	State   string `json:"state"`
	Error   string `json:"error,omitempty"`
	// Failures are the checks that fail with this version and not with the release.
	Failures []Failure `json:"failures,omitempty"`
	// Controller says that the change concerns the part that all accounts share.
	Controller bool `json:"controller,omitempty"`
	// OneWay says that the version that runs now cannot open the data once this one has.
	OneWay bool `json:"oneWay,omitempty"`
}

type Failure struct {
	Check string   `json:"check"`
	Tests []string `json:"tests"`
	Text  string   `json:"text"`
}

// Newer is a release that this installation does not have yet.
type Newer struct {
	ID    string    `json:"id"`
	Found time.Time `json:"found"`
}

type Release struct {
	ID         string    `json:"id"`
	Title      string    `json:"title,omitempty"`
	Controller bool      `json:"controller"`        // it brings a Controller of its own
	Release    string    `json:"release,omitempty"` // for one that nobody changed, as in Status
	Made       time.Time `json:"made"`
}

type Waiting struct {
	Before string    `json:"before"`
	Until  time.Time `json:"until"`
}

type Event struct {
	ID      string    `json:"id"`
	Kind    string    `json:"kind"`
	Version string    `json:"version"`
	Reason  string    `json:"reason,omitempty"`
	At      time.Time `json:"at"`
}

// Choice names a version, to install or to keep.
type Choice struct {
	Version string `json:"version"`
}

type Problem struct {
	Error string `json:"error"`
}
