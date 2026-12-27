// Package accountfiles holds the plugins for accounts that come with Kami. Each folder
// has a connector.json and, if the service needs code, a main.mjs. See README.md.
package accountfiles

import "embed"

//go:embed runtime.mjs */connector.json */main.mjs
var Files embed.FS
