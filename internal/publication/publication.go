// Package publication describes what goes out when the owner publishes a plugin. It stands by itself because
// the Controller knows the connectors, but none of the code that runs plugins.
package publication

import "errors"

// ErrNone says that there is no such plugin of the owner.
var ErrNone = errors.New("there is no plugin of yours with this id")

// Private is something of the owner that should not stand in a published file.
type Private struct {
	// Secret values are searched for but never shown.
	Secret bool
	Value  string
}

// Finding is a place that the owner should look at before publishing.
type Finding struct {
	File string `json:"file"`
	Line int    `json:"line"`
	// Kind is key, mine, email or server.
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type File struct {
	Name string `json:"name"`
	Size int    `json:"size"`
	// Text is empty for a file that is no text.
	Text string `json:"text,omitempty"`
	Data []byte `json:"-"`
}

// Publication is all that goes out.
type Publication struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	About   string `json:"about"`
	Version string `json:"version"`
	// Publisher is empty while the owner has not given a name.
	Publisher string `json:"publisher"`
	// Digest is that of the copy that runs, whatever the publisher is called.
	Digest   string    `json:"digest"`
	Files    []File    `json:"files"`
	Findings []Finding `json:"findings"`
	// Problem is what the examples of the plugin say is wrong.
	Problem string `json:"problem,omitempty"`
}
