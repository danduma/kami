//go:build unix

package hostload

import "golang.org/x/sys/unix"

func diskOf(path string) (Amount, error) {
	var stat unix.Statfs_t
	if err := unix.Statfs(path, &stat); err != nil {
		return Amount{}, err
	}
	total, free := uint64(stat.Blocks)*uint64(stat.Bsize), uint64(stat.Bavail)*uint64(stat.Bsize)
	return Amount{Used: total - min(total, free), Total: total}, nil
}
