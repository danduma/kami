# Contributing

All ideas and contributions are welcome, including features, fixes, experiments,
plugins, documentation, translations and examples. You can open a pull request
directly; an issue or prior proposal is not required. Issues are also welcome
when you want to ask a question or discuss an idea.

## Where to contribute

| Contribution | Repository |
| --- | --- |
| Harness, Controller, Host, clients, plugin SDK/runtime and project documentation | [Kami](https://github.com/kamiagent/kami) |
| Public apps and their distribution releases | [kami-apps](https://github.com/kamiagent/kami-apps) |
| New plugins, connectors, plugin-specific Skills, resources and fixes | [kami-plugins](https://github.com/kamiagent/kami-plugins) |

Fork the relevant repository, start from `main`, and open a pull
request against its `main` branch. Describe the resulting behavior and the checks
you ran. For a change spanning both repositories, link the related pull requests.

## Contributing plugins

Plugin packages and their releases belong in
[kami-plugins](https://github.com/kamiagent/kami-plugins). Follow that repository's
[contribution rules](https://github.com/kamiagent/kami-plugins/blob/main/CONTRIBUTING.md)
and [development and publishing guide](https://github.com/kamiagent/kami-plugins#develop).
The main repository keeps the shared [Host SDK](extensions/sdk/README.md),
[catalog integration](extensions/catalog/README.md) and [development examples](examples/plugins/README.md).

1. Add or update `plugins/<id>/` in the plugin repository. Include a standard
   `package.json`, a `plugin.json` display manifest, business code, and any needed
   installation scripts or resources. Keep English and Chinese display copy,
   icons, licenses and upstream notices with the plugin.
2. Use the Host-provided Cordis framework and asynchronous `ctx.host` SDK.
   Keep framework modules out of production dependencies; use development
   dependencies or optional peers for types. Compile TypeScript before packaging.
3. Put dependency installation in standard package lifecycle scripts. Keep it
   repeatable and noninteractive. Activation registers capabilities and checks
   prerequisites; service credentials and authorization are configured afterward
   through the plugin's declared authorization flow. Never commit secrets.
4. Each plugin has its own version. For a plugin release, keep `package.json`
   and `plugin.json` versions consistent. Plugin versions are independent of the
   Kami client versions.
5. With Node.js 24.9+ and the plugin's development dependencies installed, run
   `npm test` and `npm run check` from the plugin repository root. Include relevant
   tests and describe any manual checks of installation, activation and authorization.
6. Submit the PR to the plugin repository. Maintainers publish through its
   **Publish plugins** workflow: prepare upstream Skills, pack and upload release
   assets and a complete catalog in one batch Release. Ordinary commits do not publish plugins.
   Preserve published Release attachments; release a new plugin version instead
   of replacing an existing package. The current market lists the latest entries.

## Branches and commits

This repository keeps a single branch: maintainers and agents commit directly to
`main`. Outside contributors open a pull request from their own fork.

| Change | Example commit or PR title |
| --- | --- |
| New feature | `feat(mobile): add chat attachments` |
| Bug fix | `fix(host): use writable subagent test workspaces` |
| Documentation | `docs(mobile): explain Android release signing` |
| Build | `build(mobile): configure release signing` |
| Local checks | `ci(docker): smoke test the Compose stack` |

For commits and PR titles, prefer `type(scope): short summary`. Pick a scope that names the main
area, such as `host`, `controller`, `web`, `mobile`, or `docker`. Prefer an
action verb in the summary. If there is no clear scope, use `type: short summary`.
Use `test`, `refactor`, `build`, or `chore` when they describe the change better.
For a breaking change, explain the impact and any migration steps in the PR.
`type(scope)!:` or a `BREAKING CHANGE:` footer can also mark it in commit history.

Keep each commit focused on one logical change. Before committing, review the
staged changes with `git diff --cached` and check them with
`git diff --cached --check`. In the PR description, explain what changed and how
you verified it. If squashing a PR, use its title as the final commit subject
when it accurately describes the change.

These conventions are preferences. Use judgment when another name or message
is clearer. They draw on [Git's commit guidelines](https://git-scm.com/book/en/v2/Distributed-Git-Contributing-to-a-Project#_commit_guidelines)
and [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).

## Coding agents

This guide defines the contribution conventions. [AGENTS.md](AGENTS.md) gives
coding agents a short summary and points back here for details. Open the
repository root as the workspace so the tool can discover its project files.

| Tool | How it reads this project's instructions |
| --- | --- |
| [Codex](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [Cursor](https://cursor.com/docs/rules), [OpenCode](https://opencode.ai/docs/instructions/), [Cline](https://docs.cline.bot/customization/cline-rules), [Devin Local](https://docs.devin.ai/desktop/devin-local/customizations) | Read the root `AGENTS.md` directly. |
| [Claude Code](https://code.claude.com/docs/en/memory) | [`.claude/CLAUDE.md`](.claude/CLAUDE.md) imports `AGENTS.md`, including for versions and settings that rely on `CLAUDE.md`. |
| [Gemini CLI](https://geminicli.com/docs/cli/gemini-md/) | [`GEMINI.md`](GEMINI.md) imports `AGENTS.md` using the default project context filename. |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/custom-instructions-support) | Supported agent modes read `AGENTS.md`. [`.github/copilot-instructions.md`](.github/copilot-instructions.md) also points Chat and review surfaces to the shared files. |
| [Aider](https://aider.chat/docs/usage/conventions.html) | From the repository root, run `aider --read AGENTS.md --read CONTRIBUTING.md` to load both files as context. |

### Changes that Kami makes for its owner

Everybody can have their own Kami changed from a chat; see
[Changing Kami](docs/changing-kami.md). Such a change stays in that installation. To offer
one to everybody, open a pull request from a fork like for any other contribution.

## Local files

Everything on your computer that is not source goes into `work/`, at the root of the
checkout. Git, Docker and Go leave it out. Do not make other folders for it: not in
`/tmp`, in `~/Library/Caches`, or in a hidden folder.

| Folder | What it holds | May be deleted |
| --- | --- | --- |
| `work/tmp/` | Temporary files, trial copies, test output, screenshots | Always, when nothing uses it |
| `work/cache/` | Downloads and tools that come back by themselves | Always, when no check runs |
| `work/builds/` | Exports and builds for a release | After the release is installed |
| `work/ci/` | Logs and results of the checks | Yes, then every check runs again |
| `work/backups/` | Copies of data and of apps, made before an update | All but the two newest of each |
| `work/plans/`, `work/research/` | Plans for work to come, research, comparisons with other products | Ask their owner |
| `work/mockups/`, `work/sim/`, `work/swarm/` | Designs, simulator results, notes of agents | Ask their owner |
| `work/private/`, `work/server/` | Private references; the settings of a server that runs from here | No |

Tests that make a folder in the system's temporary folder and remove it when they end may
go on doing that. What stays after a command belongs in `work/`.

## Development and verification

There is no hosted CI. Before opening or merging a pull request, run
`make ci-changed` and record the result in the pull request. You need Go, Node.js 24,
Python 3, ripgrep and [uv](https://docs.astral.sh/uv/), and a running Docker engine for
the runs that use it. Logs go to `work/ci/`.

| Command | What it runs | When |
| --- | --- | --- |
| `make ci-changed` | Formatting, types and ordinary tests whose files changed since they last passed. It has no race run and only the quick simulation tests. A few slow tests, listed as `SLOW` in `scripts/ci.py`, run only after a change to what they cover. | Every change |
| `make ci-fast` | Every check that needs no Docker | Before a release, without Docker |
| `make ci` | The same, plus image builds and Docker smoke tests | Before a release or deployment, and after changes to dependencies or the build |
| `make ci-full` | The same, plus the complete Docker integration suite and the rehearsals of [changing Kami](docs/changing-kami.md) | After runtime changes |
| `make ci-nightly` | `ci-full` with nothing left out (`ci-fast` without Docker) | Each night, after `./scripts/ci-nightly.sh install` (macOS) |

All but the nightly run leave out a check that already passed with the same files; add
`--force` to `./scripts/ci.sh` to run it anyway, or `--list` to see what would run.
`scripts/ci.py` says which files each check reads. One run at a time uses the checkout,
and another one waits for it. The large Go packages run in groups side by side, so
a test must not depend on another test or on a fixed port or path. A wait for something
to happen needs a limit of a minute, because the computer may be busy.

For `internal/host` and `internal/apps`, `./scripts/ci.sh changed --only race` keeps to tests
that use concurrency themselves, and `--only sim-go` to tests written for simulated time.

Use Go 1.26. Run `make test vet check` while developing; run race tests for concurrency changes and
Docker integration for runtime changes. Normal tests must not require credentials,
Redis or cloud infrastructure. Keep upstream fixtures and source notices intact.

`sim/` drives a real Host with a scripted model and a clock that it can move. After
a change to what a Host does by itself, run `go test -tags sim` on the packages you
touched and `uv run pytest` in `sim/`. It needs no Docker and builds its own Host with
the `sim` build tag. The ordinary build has no part of this. New dates and timers that
a chat or the owner can see come from `harness/clock`, or simulated time passes them by.
Real models in `sim/` are the signed-in `claude` and `codex` programs, as in
`uv run python -m kamisim score NAME --cli claude:claude-opus-5-6 --limit-tokens N`.
They use the subscription; API keys, model addresses and paid credits are not supported
(`sim/kamisim/cli.py`). `--practice` needs neither.

`uv run python -m kamisim.front --cli claude:NAME` says what it takes to measure a model at
answering and at checking answers; `--go` does it. The Host chooses from the rows in
`internal/host/model_scores.json`, which must come from real models.

For bundled Skill Creator helper changes, also run
`python3 -m unittest discover -s tests/skills -v` with PyYAML installed (the Host
image includes it). The Docker conversation integration covers initialization,
loading the skill and its generated skills, and deletion across Host replacement.

Keep runtime orchestration in providers, external SDK/API calls in thirdparty,
and Agent execution in harness. New providers need strict configuration,
credential validation, cancellation and error tests. Do not expose SDK types in
the public runtime contract. Never commit private environment profiles or generated tokens.

Document behavior changes, data compatibility and checks performed. For large
protocol or format changes, explain the design and migration in the pull request;
a separate issue or proposal is optional. Contributions to Kami
are provided under the [GNU Affero General Public License v3.0 or later](LICENSE)
unless stated otherwise.
