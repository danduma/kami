package selfchange

import "strings"

// The parts of Kami that protect its owner. The card for installing names those that a change
// touches; the clients translate these words.
const (
	Approvals = "approvals"
	SignIn    = "sign-in"
	Sandbox   = "sandbox"
	Recovery  = "recovery"
	SavedData = "saved-data"
	Checks    = "checks"
)

var guarded = []struct {
	part  string
	paths []string
}{
	{Approvals, []string{"internal/approvals/", "internal/host/approvals.go", "internal/host/cli_approval.go", "internal/host/permissions.go", "internal/connectors/held.go", "internal/mcpclient/held.go"}},
	{SignIn, []string{"internal/authorization/", "internal/credentials/", "internal/controller/", "internal/modelauth/", "internal/httpapi/", "providers/runtime/"}},
	{Sandbox, []string{"internal/executor/", "internal/cliagents/environment.go", "internal/publicnet/", "internal/agentfs/"}},
	{Recovery, []string{"internal/keeper/", "cmd/keeper/", "internal/selfchange/", "internal/host/safe_start.go", "build/", "scripts/recover.sh", "scripts/install.sh", "compose"}},
	{SavedData, []string{"harness/session/", "harness/memory/", "internal/durablefs/"}},
	{Checks, []string{"scripts/"}},
}

// Sensitive names the protecting parts that these files belong to.
func Sensitive(files []string) []string {
	var out []string
	for _, one := range guarded {
		if touches(files, one.paths) {
			out = append(out, one.part)
		}
	}
	return out
}

func touches(files, paths []string) bool {
	for _, file := range files {
		for _, path := range paths {
			if strings.HasPrefix(file, path) {
				return true
			}
		}
	}
	return false
}
