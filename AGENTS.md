# Kami agent instructions

Before preparing a commit, read the
[contribution guide](CONTRIBUTING.md#branches-and-commits). Apply these defaults
when the user has not specified a different workflow:

- Work directly on `main`. Do not create branches, and do not open pull requests
  from branches of this repository. Commit often and in small groups, since
  several agents may share the checkout.
- Prefer `type(scope): short summary` for commit titles. Use
  `feat` for features, `fix` for bug fixes, and `docs` for documentation changes.
  Omit the scope when there is no clear area.
- Keep unrelated changes in separate commits. Review the staged diff and record
  relevant verification in the commit message.

These are project preferences. Follow an explicitly requested branch, commit
message, or push target. The [contribution guide](CONTRIBUTING.md) also covers
project structure and verification. There is no hosted CI.

## A copy that Kami gave you

Kami can change itself for its owner. Then a Kami Host gives you a copy of this source, in a
folder below `.dsh/self/work`, and your task says so. There the Host makes the commits, runs
the checks and builds. The rules here about `main`, commits, versions, `make ci-changed`, the
nightly run, private files and Docker do not apply. Everything about how the code is written
does.

## Local files go into `work/`

Put everything that is not source into the ignored folder `work/`: temporary files into `work/tmp`,
release exports and builds into `work/builds`, copies made before an update into `work/backups`, designs
into `work/mockups`, plans into `work/plans`, research into `work/research`, swarm runs into `work/swarm` (instead of `.ultrapowers/swarm`). Do not write to
`/tmp`, `~/Library/Caches`, `.cache`, `.local` or another place, also when a skill or a habit says so. Delete your
files in `work/tmp` and `work/builds` before you finish, and keep only the two newest backups of each kind. The
[contribution guide](CONTRIBUTING.md#local-files) lists the folders.

## Checks

- While working, run only the tests of what you touched.
- Before finishing a change, run `make ci-changed` once. It takes a few minutes and
  leaves out every check whose files are the same as when it last passed. A
  documentation change needs none.
- `make ci-changed` leaves the race and simulation runs to the nightly one. After a change
  to locks, channels or goroutines, also run `./scripts/ci.sh changed --only race`. After a
  change to `sim/` or to simulated time, run the simulation tests that cover it.
- Run `make ci` (`make ci-fast` without Docker) only before a release or deployment,
  after changing dependencies, `build/` or the Docker setup, or when the user asks.
  Plans that say `make ci` for an ordinary change mean `make ci-changed`.
- Do not run the whole suite by hand or start parts of it beside a run. Several agents
  share this computer; `scripts/ci.sh` runs one at a time, waits for its turn and reuses
  results. For one check, use `./scripts/ci.sh changed --only CHECK`.
- Every check runs again each night. If a run says that the nightly one failed, look at
  `work/ci/nightly.log`, and tell the user if your change is not the cause.

## Checks in Kami ask the owner

A check in Kami's code must not simply refuse what the owner may decide. Make an approval card
(`internal/approvals`) and go on once it is allowed. What the owner already allowed, no later check
may refuse; test the whole way from the button to the result. Refuse only what no button may allow,
and always say why where the owner reads it. See
[Approvals and the bell](docs/conversations-and-agents.md#approvals-and-the-bell).

## Private files

The repository is public, and this computer holds the owner's chats, mail and sign-ins in
ignored folders. Before a commit, run `./scripts/check-private.sh --if-due`. It checks
about once a week that `.gitignore` and `.dockerignore` still cover them. If it finds
something, do not commit that file, and tell the owner. Test cases made from real
events need invented people, places, amounts and dates.

Plans, research and comparisons with other products do not go into this repository, not even into `docs/`:
they belong in `work/plans` and `work/research`. Also leave out of code, texts and commit messages the names of
the owner's computers, other projects and accounts, and of the products that something was compared with. Write
all text in your own words, prompts too.

## Client versions and build numbers

Change client versions or mobile build numbers only when the user explicitly
requests a version or build-number update. Feature work, bug fixes, tests,
packaging, Expo Prebuild, check runs, tags and Release creation do not implicitly
authorize a version bump. Use the requested version; ask for the target version
if it is not specified or otherwise clear from the user's instructions.

For an authorized client version update, keep these values synchronized:

- `version` in `desktop/package.json`, `mobile/package.json` and
  `frontend/package.json`.
- The top-level `version` and `packages[""].version` in each corresponding
  `package-lock.json`. Do not change dependency versions as part of this step.
- `expo.version` in `mobile/app.json`.

`desktop/package.json` is the release-version source. Preserve the package
names `kami-desktop`, `kami-mobile` and `kami-web`, and existing application
identifiers. The manually entered release tag does not determine the version.

For an explicitly requested new mobile release, also advance
`expo.android.versionCode` (integer) and `expo.ios.buildNumber` (string) in
`mobile/app.json`, unless the user specifies a different scope or exact values.
These build numbers are independent; they do not have to match each other or
the display version. A build-number-only request leaves display versions alone.
Expo Prebuild copies these configured values into generated native projects;
it does not increment them. Update the Expo configuration, rather than treating
ignored generated Android/iOS files as the version source of truth.

After a version update, run `node scripts/client-release-config.cjs` and verify
the lockfile root versions agree. Report the resulting display version and both
mobile build numbers.
