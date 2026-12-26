// Package failure names why speech did not work. Clients own the wording.
package failure

import (
	"errors"
	"io/fs"
	"syscall"
)

const (
	Network      = "network"
	DiskFull     = "disk_full"
	Corrupt      = "corrupt"
	NotInstalled = "not_installed"
	SignedOut    = "signed_out"
	Limit        = "limit"
	Unavailable  = "speech_unavailable"
)

// Error keeps the details for the log. Only its Code goes to clients.
type Error struct {
	Code string
	Err  error
}

func New(code, message string) *Error { return &Error{code, errors.New(message)} }

func (e *Error) Error() string { return e.Code + ": " + e.Err.Error() }
func (e *Error) Unwrap() error { return e.Err }

// Code names an error from what the system reported, or gives the other code.
func Code(err error, other string) string {
	var known *Error
	switch {
	case errors.As(err, &known):
		return known.Code
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		return DiskFull
	case errors.Is(err, fs.ErrPermission):
		return Unavailable
	}
	return other
}
