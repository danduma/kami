//go:build !unix

package hostload

func diskOf(string) (Amount, error) { return Amount{}, ErrUnavailable }
