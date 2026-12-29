package keeper

import "testing"

func TestASavedLimitFitsASmallerDocker(t *testing.T) {
	for _, one := range []struct {
		limit any
		has   int64
		want  any
	}{{4e9, 2, int64(2e9)}, {4e9, 10, 4e9}, {0.5e9, 2, 0.5e9}, {4e9, 0, 4e9}, {nil, 2, nil}} {
		host := object{"NanoCpus": one.limit}
		if fewerCPUs(object{"HostConfig": host}, one.has); host["NanoCpus"] != one.want {
			t.Errorf("%v of %d: %v, want %v", one.limit, one.has, host["NanoCpus"], one.want)
		}
	}
	fewerCPUs(object{}, 2)
}
