# Plugins for accounts

Each folder here connects Kami to one service. It has two files:

- `connector.json` says everything about the service that needs no code: its hosts, the
  fields that the owner fills in, how a sign-in is renewed, what Kami is told about the
  service, which sources are kept searchable, and what a post there can be. Its fields are
  those of `Description` in [`thirdparty/accounts/plugin.go`](../../thirdparty/accounts/plugin.go).
- `main.mjs` is the plugin's program. It exports an object with these functions, of which
  each gets its input and `kami`:

  | Function | Input | Returns |
  | --- | --- | --- |
  | `profile` | `values` | `{name, handle, picture}`, and `form` if the server has limits of its own |
  | `list` | `source`, `values`, `since` | nothing; it gives items to `kami.items`, with a `record` if they belong to the data of the business |
  | `act` | `action`, `input`, `values` | what came of an action from `connector.json` |
  | `publish` | `post`, `values` | `{url}` |
  | `find` | `post`, `values` | `{url}`, with an empty `url` if the post is not there, or `null` if the service cannot tell |

  [`runtime.mjs`](runtime.mjs) starts it and documents what `kami` offers.

## What Kami does, and the program does not

A program starts for one job and ends with it. It has no network and sees no files but its
own. It asks Kami for every request, and Kami adds the sign-in, so that the program never
sees a key. Kami sends requests only to the hosts in `connector.json`. It refuses a change
anywhere but in `publish` and `act`, and those wait until the owner pressed the button, or
allowed changes without a question. An action that says it only reads can change nothing.

A program marks the one request that makes a post public with `publishes: true`. Kami notes
that on disk first. If the answer is lost, or Kami stops at that moment, it calls `find`
before anything is sent again, so nothing is posted twice.

`kami.once(name, make)` keeps what a step returned, such as an uploaded picture, for the
next attempt.

## A plugin of your own

Ask Kami for it. The tool `plugin` makes a project in `/root/harness/workspaces/plugins/<id>`,
checks its examples without a network, and installs it while Kami runs. The skill
[`plugin-builder`](../../internal/host/skills/plugin-builder/SKILL.md) tells the CLI agents
how, and [its reference](../../internal/host/skills/plugin-builder/references/plugin.md) has
every field of `connector.json` and everything that `kami` offers.

## Checks

`go test ./internal/accountplugins` runs every program against answers as the services
document them. They need Node.js.
