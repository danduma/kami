#!/usr/bin/env python3
"""Run the project's checks locally. scripts/ci.sh starts this.

  changed  what the current files need (the everyday check): formatting, types and ordinary tests.
           A few slow tests run only after a change to what they cover. The race and simulation
           runs are left to the others, which the nightly run is one of
  fast     every check that does not need Docker
  all      fast, plus image builds and Docker smoke tests
  full     all, plus the complete Docker integration suite and the rehearsals of changing Kami

Each check says which files it reads. A check that passed with exactly those files is not run
again, unless --force is given. --against DIR takes another checkout as one where everything
passed: only what differs from it is checked, down to the Go packages. One run at a time uses the checkout; a second one waits, and then
uses the results of the first where they fit. Logs are in work/ci.
"""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
LOGS = ROOT / "work" / "ci"
# 6 of 10 processors. Most tests wait more than they compute, but other agents work here too.
SLOTS = min(6, max(2, (os.cpu_count() or 2) * 6 // 10))
DAY = 86400

# ---- the files that each check reads: folders end in "/", "!" takes something out again

NOT_CODE = ["!docs/", "!reports/", "!research_notes/", "!test-results/"]
# Of the apps, Go tests use the texts, and the scripts that open an App in a browser.
GO = ["", *NOT_CODE, "!sim/", "!assets/", "!frontend/", "!mobile/", "!desktop/", "frontend/embed_disabled.go", "frontend/embed_release.go", "frontend/src/i18n/", "frontend/tests/",
      "mobile/scripts/", "desktop/scripts/", "!*.test.ts", "!*.test.cjs", "!AGENTS.md", "!CONTRIBUTING.md", "!README.md", "!README.zh-CN.md"]
CLIENT = ["frontend/", "mobile/", "extensions/", "api/", "assets/", "build/apps/", "internal/apps/", "internal/cards/",
          "internal/clientlocale/", "internal/themes/", "docs/providers.md"]
IMAGES = ["", *NOT_CODE, "!sim/", "!mobile/", "!desktop/", "docs/providers.md"]
READS = {
    "ci-self": ["scripts/", "frontend/", "mobile/", "desktop/"],
    "plugin-runtime": ["extensions/"],
    "formatting": ["*.go"],
    "web": CLIENT + ["*.go", "go.mod", "go.sum"],  # It also builds the Controller with the web app in it.
    "mobile": CLIENT,
    "app-view": ["mobile/modules/app-view/", "mobile/tests/iosAppView.test.cjs", "mobile/tests/appView/", "mobile/tests/native/AppViewTests.swift"],
    "desktop": CLIENT + ["desktop/", "scripts/"],
    "business-apps": ["build/apps/", "extensions/apps/", "internal/company/", "internal/shared/", "internal/apps/runtime.go", "tests/business/",
                      "frontend/tests/businessApps.cjs", "frontend/tests/businessAppsTypes.cjs", "frontend/tests/businessAppsJourney.cjs", "frontend/tests/mapApp.cjs"],
    "go": GO,
    "race": GO,
    "sim-go": GO,
    "sim-python": GO + ["sim/", "!sim/runs/"],
    "kami-prompt": GO + ["sim/kamisim/", "sim/tests/test_kami_prompt.py", "sim/pyproject.toml", "sim/uv.lock"],
    "sim-quick": ["sim/", "!sim/runs/"],
    "vulnerabilities": ["*.go", "go.mod", "go.sum"],
    "images": IMAGES, "host-image": IMAGES, "web-chat": IMAGES, "integration": IMAGES, "self-change": IMAGES, "installer": IMAGES, "compose": IMAGES,
}
KEPT = {"vulnerabilities": DAY, "images": DAY, "host-image": DAY, "web-chat": DAY, "integration": DAY, "self-change": DAY,
        "installer": DAY, "compose": DAY}  # These also depend on something outside the checkout.

# Go tests that take long. The everyday run leaves them out until one of these files changes; every
# other run has them among the tests of their package.
APP_CHECK = ["internal/apps/check.go", "internal/apps/check_page.html", "internal/apps/check_runtime.mjs", "internal/apps/application.go"]
SLOW = {
    "slow-home": ("internal/host", ["TestPersistentHome"], ["internal/host/persistent_home.go", "internal/host/persistent_home_test.go"]),
    "slow-plugins": ("internal/host", ["TestPluginSuccessfulRecordsAndSingleBackgroundRecovery", "TestPluginThatNeverStartsCanBeRestartedAndDisabled"],
                     ["internal/host/account_plugin_lifecycle.go", "internal/host/account_plugin_lifecycle_test.go", "internal/host/account_plugins.go",
                      "internal/plugins/", "internal/accountplugins/", "extensions/"]),
    "slow-delivery": ("internal/host", ["TestAStoppedDeliveryEndsWithOneMessageInEach"], ["internal/host/owner_message.go", "internal/host/owner_message_test.go"]),
    "slow-app-refusal": ("internal/host", ["TestAWorkerHearsWhyItsBuildWasRefused"],
                         [*APP_CHECK, "internal/host/app_check.go", "internal/host/app_check_test.go", "internal/host/app_tool.go", "build/apps/"]),
    "slow-app-checks": ("internal/apps", ["TestABrokenBuildNeverReplacesAWorkingApp", "TestABrokenUpdateKeepsTheInstalledApp", "TestAReactAppIsPublished",
                                          "TestAWidgetIsLookedAtInAChat", "TestWorkingBuildsAreNotRefused"],
                        [*APP_CHECK, "internal/apps/check_test.go", "internal/apps/application_test_helpers_test.go", "build/apps/"]),
}
READS.update({name: reads for name, (_, _, reads) in SLOW.items()})
EVERYDAY = ["ci-self", "plugin-runtime", "formatting", "web", "mobile", "app-view", "desktop", "business-apps", "go", *SLOW, "kami-prompt", "sim-quick", "vulnerabilities"]
WITHIN = {"go": list(SLOW), "sim-python": ["kami-prompt", "sim-quick"]}  # What a whole run of a check includes.
DOCKER = ["images", "host-image", "web-chat", "integration", "self-change", "installer", "compose"]
# Kami is changed, built from its source, updated and recovered, each time on an installation of its own.
REHEARSALS = "^TestDocker(AChange|AKeptKami|AnUpdate|KamiIsChanged|NothingIsSwitched|RecoveryWithout|TwoAccounts)"
# The tests of the simulator that end within seconds.
SIM_QUICK = """cases judge life owner_message pilot recall save_google score scheduled_tasks scripted_model stats topic_labels write""".split()

# Go remembers results by the files that a test opens itself. Programs that tests start read others
# in these folders unseen, so a package that names one runs again after a change there.
UNSEEN = ["extensions/", "build/apps/", "desktop/scripts/", "mobile/scripts/", "frontend/tests/", "tests/"]

RACE = """harness/agent harness/session harness/schedule internal/hostruntime internal/controller internal/config
internal/plugins internal/mcpclient internal/credentials internal/authorization enginebridge internal/sessionmeta
internal/engineadapters/nativehost internal/httpapi internal/host internal/board internal/proactive internal/apps
internal/appmarket internal/modelauth internal/channels internal/connectors internal/keeper internal/selfchange
thirdparty/accounts""".split()
# Packages that take long because their tests run one after another, and in how many groups they run instead.
BIG = {"internal/host": 5, "internal/cliagents": 5, "internal/apps": 3, "internal/cliagents/tasks": 2, "internal/cliagents/driver": 1}
LIMIT = "-timeout=20m"
CONCURRENT = re.compile(r"\bgo func\b|\bsync\.|\batomic\.|\bmake\(chan\b|\berrgroup\b")
SIMULATED = re.compile(r"^//go:build sim$", re.M)


def say(*words):
    print(*words, flush=True)


def output(*command, check=True):
    return subprocess.run(command, cwd=ROOT, check=check, capture_output=True, text=True).stdout


# ---- which files changed

class Files:
    """The checkout as it is now, with changes that nobody committed yet."""

    hashed = {}  # The content of files that this program has read, for as long as they stay the same.

    def __init__(self, root=ROOT):
        self.root = root
        listed = subprocess.run(["git", "ls-files", "-zco", "--exclude-standard"], cwd=root, check=True, capture_output=True).stdout
        self.names = sorted({name for name in os.fsdecode(listed).split("\0") if name})
        self.known = {}

    def of(self, patterns):
        chosen = []
        for name in self.names:
            taken = False
            for pattern in patterns:
                wanted = not pattern.startswith("!")
                pattern = pattern.lstrip("!")
                if (pattern == "" or pattern == name or pattern.endswith("/") and name.startswith(pattern)
                        or pattern.startswith("*") and name.endswith(pattern[1:])):
                    taken = wanted
            if taken:
                chosen.append(name)
        return chosen

    def digest(self, patterns, *extra):
        total = hashlib.sha256(repr(extra).encode())
        for name in self.of(patterns):
            total.update(f"{name}\0{self.content(name)}\n".encode())
        return total.hexdigest()

    def content(self, name):
        if name not in self.known:
            path = self.root / name
            try:
                now = path.lstat()
                state = (now.st_ino, now.st_size, now.st_mtime_ns, now.st_ctime_ns)
                if self.hashed.get(path, (None,))[0] != state:
                    content = os.readlink(path).encode() if path.is_symlink() else path.read_bytes()
                    self.hashed[path] = state, hashlib.sha256(content).hexdigest()
                self.known[name] = self.hashed[path][1]
            except (FileNotFoundError, IsADirectoryError, NotADirectoryError):
                self.known[name] = "gone"
        return self.known[name]

    def differing(self, other):
        """The files that are not the same in another checkout, or are only in one of the two."""
        names = {name for files in (self, other) for name in files.names if files.content(name) != "gone"}
        return sorted(name for name in names if self.content(name) != other.content(name))


class Memory:
    """A small JSON file in the log folder."""

    def __init__(self, name):
        self.path = LOGS / name
        try:
            self.data = json.loads(self.path.read_text())
        except (FileNotFoundError, ValueError):
            self.data = {}

    def save(self):
        fresh = self.path.with_suffix(".new")
        fresh.write_text(json.dumps(self.data, indent=1, sort_keys=True))
        fresh.replace(self.path)


# ---- running things

class Task:
    def __init__(self, stage, name, *commands, slots=1, cwd=ROOT, env=None, expect=()):
        self.stage, self.name, self.commands, self.slots, self.cwd = stage, name, commands, slots, cwd
        self.env, self.expect = env or {}, set(expect)
        self.log = LOGS / f"{name}.log"

    def start(self):
        self.began = time.time()
        # One shell runs the commands in turn, in a group of its own that can be stopped as a whole.
        script = "set -euo pipefail\n" + "\n".join(self.commands)
        with open(self.log, "w") as log:
            self.process = subprocess.Popen(["bash", "-c", script], cwd=self.cwd, env={**os.environ, **self.env}, stdin=subprocess.DEVNULL,
                                            stdout=log, stderr=subprocess.STDOUT, start_new_session=True)

    def passed(self):
        self.seconds = time.time() - self.began
        if self.process.returncode:
            return False
        if self.expect:  # Every test of a group must have reported, so that none is lost between groups.
            missing = self.expect - {name for name, _ in results(self.log)}
            if missing:
                with open(self.log, "a") as log:
                    log.write(f"\nerror: these tests did not run: {' '.join(sorted(missing))}\n")
                return False
        return True


def results(log):
    return [(name, float(seconds)) for name, seconds in
            re.findall(r"^--- (?:PASS|SKIP|FAIL): (\S+) \(([\d.]+)s\)", log.read_text(errors="replace"), re.M)]


running = []


def stop_everything(*_):
    # The next run may start as soon as this one ends, so nothing may stay behind. npm ignores the first signal.
    say("\nStopping.")
    for send, patience in ((signal.SIGTERM, 5), (signal.SIGKILL, 5)):
        for task in running:
            try:
                os.killpg(task.process.pid, send)
            except (ProcessLookupError, PermissionError):
                pass
        until = time.time() + patience
        while time.time() < until and any(alive(task) for task in running):
            time.sleep(0.1)
    os._exit(130)


def alive(task):
    task.process.poll()
    try:
        os.killpg(task.process.pid, 0)
        return True
    except (ProcessLookupError, PermissionError):
        return False


def run(tasks, starts=lambda stage: None, passes=lambda stage: None):
    """Runs tasks side by side as far as the slots go, in order. Returns the failed ones.

    `starts` hears of each check before its first task, and `passes` after its last one if all passed.
    """
    waiting, failed, begun = list(tasks), [], set()
    while waiting or running:
        free = SLOTS - sum(task.slots for task in running)
        while waiting and min(waiting[0].slots, SLOTS) <= free:  # In order, so that a large task gets its turn.
            task = waiting.pop(0)
            task.slots = min(task.slots, SLOTS)
            if task.stage not in begun:
                begun.add(task.stage)
                starts(task.stage)
            task.start()
            running.append(task)
            free -= task.slots
        time.sleep(0.05)
        for task in [task for task in running if task.process.poll() is not None]:
            running.remove(task)
            if task.passed():
                say(f"ok    {task.name}  {task.seconds:.0f}s")
            else:
                say(f"FAIL  {task.name}  {task.seconds:.0f}s  ({task.log.relative_to(ROOT)})")
                failed.append(task)
            if not any(other.stage == task.stage for other in waiting + running + failed):
                passes(task.stage)
    return failed


def explain(failed):
    for task in failed:
        say(f"\n== {task.name}")
        say(summary(task))


def summary(task):
    text = task.log.read_text(errors="replace").splitlines()
    marked = [line for line in text if re.search(r"^ *--- FAIL|^FAIL|^✖|rror:|DATA RACE|^panic:|^ +\S+_test\.go:\d+: |^\S+\.go:\d+:\d+: ", line)][:40]
    return "\n".join(line[:300] for line in [*marked, "...", *text[-15:]])


# ---- the checks

def installs(files, stages, force):
    """Client packages are installed again only after their lockfile changed."""
    tasks = []
    # The other two clients are built from the sources of the web app, with its packages.
    needed = [name for name, users in (("frontend", {"web", "mobile", "desktop"}), ("mobile", {"mobile"}), ("desktop", {"desktop", "business-apps"}))
              if users & set(stages)]
    for name in needed:
        wanted = files.digest([f"{name}/package.json", f"{name}/package-lock.json", f"{name}/.npmrc", f"{name}/patches/"], output("node", "--version"))
        mark = ROOT / name / "node_modules" / ".kami-ci"
        if force or not mark.exists() or mark.read_text() != wanted:
            tasks.append(Task("install", f"install-{name}", f"npm --prefix {name} ci --prefer-offline --no-audit --no-fund",
                              f"printf %s {wanted} > {name}/node_modules/.kami-ci"))
    return tasks


def groups(tests, count, times):
    """Splits tests into groups that take about as long as each other."""
    made = [[0.0, []] for _ in range(count)]
    for test in sorted(tests, key=lambda test: (-times.get(test, 0.5), test)):
        least = min(made, key=lambda group: group[0])
        least[0] += times.get(test, 0.5)
        least[1].append(test)
    return [sorted(group) for _, group in made if group]


def narrowed(package, tests, pattern):
    """The tests that match, or all tests of a file whose build line matches."""
    chosen = set()
    for file in (ROOT / package).glob("*_test.go"):
        text = file.read_text()
        for found in re.finditer(r"^func ((?:Test|Fuzz|Example)\w*)\(.*?^}", text, re.M | re.S):
            if pattern.search(text if pattern is SIMULATED else found[0]):
                chosen.add(found[1])
    return [test for test in tests if test in chosen]


def unseen_folders(package):
    """The folders outside a package that its programs read, by the paths in its Go files."""
    text = "".join(file.read_text() for file in (ROOT / package).glob("*.go"))
    return tuple(folder for folder in UNSEEN if re.search(rf'"(\.\./)+{re.escape(folder)}', text))


def go_packages():
    """All packages of this project: the folder of each, and those that it needs itself, also for its tests."""
    found, decoder, text = {}, json.JSONDecoder(), output("go", "list", "-e", "-json=ImportPath,Dir,Imports,TestImports,XTestImports", "./...")
    while text := text.lstrip():
        package, end = decoder.raw_decode(text)
        text = text[end:]
        found[package["ImportPath"]] = (os.path.relpath(package["Dir"], ROOT),
                                        {name for kind in ("Imports", "TestImports", "XTestImports") for name in package.get(kind, [])})
    return found


def package_of(name, folders):
    """The package whose folder is nearest to a file, for what it embeds and its test data."""
    folder = os.path.dirname(name) or "."
    while folder not in folders and folder != ".":
        folder = os.path.dirname(folder) or "."
    return folders.get(folder)


def touched_packages(changed, packages):
    """The folders of the Go packages whose tests could end differently after a change to these files."""
    folders = {folder: name for name, (folder, _) in packages.items()}
    if any(name in ("go.mod", "go.sum") for name in changed):
        return set(folders)
    touched = {package_of(name, folders) for name in changed} - {None}
    touched |= {name for name, (folder, _) in packages.items() if (unseen := unseen_folders(folder)) and any(file.startswith(unseen) for file in changed)}
    grown = True
    while grown:
        more = {name for name, (_, needs) in packages.items() if name not in touched and needs & touched}
        touched, grown = touched | more, bool(more)
    return {packages[name][0] for name in touched}


def failed_tests(task):
    """The tests that failed, with their package if the log names it, or an empty list for anything else."""
    found, waiting = [], []
    for line in task.log.read_text(errors="replace").splitlines():
        if test := re.match(r"--- FAIL: (\S+)", line):
            waiting.append(test[1])
        elif package := re.match(r"FAIL\t(\S+)", line):
            found += [f"{package[1]} {test}" for test in waiting] or [package[1]]
            waiting = []
        elif mark := re.match(r"✖ (.+?) \([\d.]+ms\)$", line):  # of Node
            found.append(mark[1])
    return sorted(set(found + waiting))


def reads(files, folders):
    # This skips no test, but Go keeps results apart by it: after a change there, only these packages run again.
    seen = files.digest([*folders, "!*.test.ts", "!*.test.cjs"])[:16]
    return ["-skip", f"'^unseen-{seen}$'"] if folders else []


def go_tasks(stage, packages, flags, keep, force, files, plans):
    """One task for most packages, and groups of tests for the big ones. Lists tests, so it compiles.

    `keep` chooses among the tests of a big package.
    """
    flags = [*flags, LIMIT, *(["-count=1"] if force else [])]

    alike = {}
    for package in packages:
        if package not in BIG:
            alike.setdefault(unseen_folders(package), []).append(package)
    tasks = []
    for folders, some in sorted(alike.items(), key=lambda item: -len(item[1])):
        name = "-".join([stage, *(folder.strip("/").replace("/", "-") for folder in folders)])
        tasks.append(Task(stage, name, " ".join(["go test", *flags, *reads(files, folders), *(f"./{package}" for package in some)]), slots=1 if folders else 3))
    big = {f"{stage}-{package.rsplit('/', 1)[1]}": package for package in packages if package in BIG}
    lists = {name: Task(stage, f"{name}-list", " ".join(["go test", *flags, "-list", "'.*'", f"./{package}"]), slots=2) for name, package in big.items()}
    if failed := run(lists.values()):
        return tasks, failed
    for name, package in big.items():
        every = re.findall(r"^(?:Test|Fuzz|Example)\w*$", lists[name].log.read_text(), re.M)
        tests = keep(package, every) if keep else every
        # Go remembers a result together with the names it ran, so groups stay as they are until the tests change.
        saved = name if tests == every else f"{name}-part"
        plan = plans.data.get(saved)
        if not plan or len(plan) != min(BIG[package], len(tests)) or sorted(sum(plan, [])) != sorted(tests):
            plan = plans.data[saved] = groups(tests, BIG[package], plans.data.get("seconds", {}).get(name, {}))
        for number, group in enumerate(plan, 1):
            tasks.append(Task(stage, f"{name}-{number}", go_group(package, group, [*flags, *reads(files, unseen_folders(package))]), expect=group))
    return tasks, []


def go_group(package, tests, flags):
    return " ".join(["go test", *flags, "-v", "-run", f"'^({'|'.join(tests)})$'", f"./{package}"])


def without_slow(package, tests):
    slow = {test for where, some, _ in SLOW.values() if where == package for test in some}
    return [test for test in tests if test not in slow]


def simulated_packages():
    found = subprocess.run(["rg", "-l", "-g", "*.go", "^//go:build !?sim$", "."], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return sorted({os.path.normpath(os.path.dirname(name)) for name in found.split()})


def python_task(stage, name):
    return Task(stage, f"{stage}-{name}" if stage != "kami-prompt" else stage,
                f"uv run --locked pytest -p no:cacheprovider --durations=5 tests/test_{name}.py", cwd=ROOT / "sim")


def python_tasks(plans):
    times = plans.data.get("seconds", {}).get("sim-python", {})
    names = sorted((path.name for path in (ROOT / "sim" / "tests").glob("test_*.py")), key=lambda name: (-times.get(name, 1e6), name))
    return [python_task("sim-python", name[5:-3]) for name in names]


def clients(stages):
    # Files that somebody deleted without a commit are still listed.
    unformatted = """found="$(git ls-files -zco --exclude-standard "*.go" | perl -0ne 'chomp; print "$_\\0" if -e' | xargs -0 "$(go env GOROOT)/bin/gofmt" -l)"; [[ -z "$found" ]] || { echo "$found"; exit 1; }"""
    known = {
        "ci-self": ["python3 scripts/test-ci.py"],
        "formatting": [unformatted],
        "plugin-runtime": ["for part in cordis sdk; do pnpm --dir extensions/$part install --frozen-lockfile --ignore-scripts; done",
                           "for part in cordis sdk; do pnpm --dir extensions/$part test; done"],
        "web": ["npm --prefix frontend run build", "mkdir -p bin", "go build -tags webui -trimpath -o bin/controller ./cmd/controller",
                "npm --prefix frontend test"],
        "mobile": ["npm --prefix mobile run typecheck", "cd mobile",
                   "node --experimental-strip-types --test $(ls tests/*.test.ts tests/*.test.cjs | grep -v iosAppView)"],
        "app-view": ["node --test mobile/tests/iosAppView.test.cjs"],
        "desktop": ["npm --prefix desktop run check"],
        "business-apps": ["[[ -d build/apps/node_modules/maplibre-gl ]] || npm --prefix build/apps ci --prefer-offline --no-audit --no-fund",
                          "node --test frontend/tests/businessAppsTypes.cjs frontend/tests/businessAppsJourney.cjs frontend/tests/mapApp.cjs"],
    }
    return [Task(name, name, *commands) for name, commands in known.items() if name in stages]


def docker(stages):
    known = {
        "images": ["make image image-controller image-keeper"],
        "host-image": ["./scripts/smoke-image.sh"],
        "web-chat": ["go test -tags webui ./tests/integration -run '^TestDockerWebChatPreview$' -v"],
        "integration": [f"go test -tags webui {LIMIT.replace('20', '60')} ./tests/integration -skip '{REHEARSALS}' -v"],
        "self-change": ["go test ./internal/keeper -run '^TestDocker' -v",
                        f"go test {LIMIT.replace('20', '180')} ./tests/integration -run '{REHEARSALS}' -v"],
        "installer": ["python3 scripts/test-install.py"],
        "compose": ["python3 scripts/smoke-cli.py"],
    }
    return [Task(name, name, *commands, slots=SLOTS, env={"RUN_DOCKER_INTEGRATION": "1"}) for name, commands in known.items() if name in stages]


# ---- one run

def environment(stages):
    simulator = {"sim-python", "sim-quick", "kami-prompt"} & set(stages)
    for tool in ("go", "node", "npm", "python3", "rg", *(["uv"] if simulator else [])):
        if not shutil.which(tool):
            sys.exit(f"Missing required tool: {tool}")
    # The patched Go 1.26 release to test with; raise it when govulncheck reports standard library fixes.
    os.environ.setdefault("GOTOOLCHAIN", "go1.26.12")
    os.environ.setdefault("GOFLAGS", "-p=4")
    # Plugin installation depends on the exact pnpm the Host image ships, so use that version
    # from a private copy instead of whatever is installed globally.
    version = json.loads((ROOT / "extensions/cordis/package.json").read_text())["packageManager"].split("@")[1]
    home = ROOT / "work" / "cache" / f"pnpm-{version}"
    if not (home / "node_modules/.bin/pnpm").exists():
        subprocess.run(["npm", "install", "--prefix", home, "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", f"pnpm@{version}"], check=True)
    os.environ["PATH"] = f"{home}/node_modules/.bin:{os.environ['PATH']}"


def take_turn(mode):
    turn = open(LOGS / "lock", "a+")
    try:
        fcntl.flock(turn, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        turn.seek(0)
        say(f"Waiting for another run to finish: {turn.read().strip() or 'just started'}")
        fcntl.flock(turn, fcntl.LOCK_EX)
    turn.seek(0)
    turn.truncate()
    turn.write(f"'{mode}', process {os.getpid()}, since {time.strftime('%H:%M')}")
    turn.flush()
    return turn


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("mode", nargs="?", default="all", choices=["changed", "fast", "all", "full"])
    parser.add_argument("--force", action="store_true", help="run every check again, whatever passed before")
    parser.add_argument("--only", action="append", metavar="CHECK", choices=list(READS), help="only this check; may be repeated")
    parser.add_argument("--list", action="store_true", help="say which checks would run, and stop")
    parser.add_argument("--against", metavar="DIR", type=Path, help="check only what differs from this other checkout")
    parser.add_argument("--keep-going", action="store_true", help="run everything, also after a failure")
    parser.add_argument("--result", metavar="FILE", type=Path, help="also write what failed to this JSON file")
    options = parser.parse_args()
    mode, part = options.mode, options.mode == "changed"

    signal.signal(signal.SIGINT, stop_everything)  # Also when a shell started this in the background with it ignored.
    signal.signal(signal.SIGTERM, stop_everything)
    LOGS.mkdir(parents=True, exist_ok=True)
    stages = [name for name in READS if name in EVERYDAY] if part else [name for name in READS if name not in [*DOCKER, *sum(WITHIN.values(), [])]]
    if mode in ("all", "full"):
        stages += [name for name in DOCKER if name not in (["web-chat"] if mode == "full" else ["integration", "self-change"])]
    if options.only:
        stages = [name for name in READS if name in options.only]
    environment(stages)
    if any(name in KEPT and name != "vulnerabilities" for name in stages) and not options.list:
        if subprocess.run(["docker", "info"], capture_output=True).returncode:
            sys.exit("Docker is not running. Start it, or run 'make ci-fast' to skip the Docker checks.")
    turn = None if options.list else take_turn(mode)
    began = time.time()

    files, passed, plans = Files(), Memory("passed.json"), Memory("plans.json")
    tools = (output("node", "--version"), os.environ["GOTOOLCHAIN"], hashlib.sha256(Path(__file__).read_bytes()).hexdigest())

    def digest(files, name):
        # Everyday runs ask about known vulnerabilities again only for other dependencies.
        reads = ["go.mod", "go.sum"] if part and name == "vulnerabilities" else READS[name]
        return files.digest(reads, tools)

    before = {name: digest(files, name) for name in stages}
    other = options.against and Files(options.against.resolve())
    changed = files.differing(other) if other else []

    def same(name):
        if other:
            return digest(other, name) == before[name]
        for kind in ("whole", "part") if part else ("whole",):
            old = passed.data.get(f"{name}/{kind}")
            if old and old["files"] == before[name] and time.time() - old["at"] < KEPT.get(name, 7 * DAY):
                return True
        return False

    left_out = [] if options.force else [name for name in stages if same(name)]
    stages = [name for name in stages if name not in left_out]
    if left_out:
        say("same  " + ", ".join(left_out))
    if options.list:
        say("run   " + (", ".join(stages) or "nothing"))
        return

    def starts(name):
        # The tests of the Go checks were listed before, so those count from the start of the run.
        if name in before and name not in ("go", "race", "sim-go"):
            before[name] = digest(Files(), name)

    def passes(name):
        """Remembers a check that passed, unless somebody changed its files meanwhile."""
        if name not in before:
            return
        now = Files()
        if digest(now, name) != before[name]:
            say(f"note  files of {name} changed during its run, so it runs again next time")
            return
        whole = not part or name not in ("go", "race", "sim-go", "vulnerabilities")
        passed.data[f"{name}/{'whole' if whole else 'part'}"] = {"files": before[name], "at": time.time()}
        for included in WITHIN.get(name, []) if whole else []:
            passed.data[f"{included}/whole"] = {"files": digest(now, included), "at": time.time()}
        passed.save()

    broken = []

    def report():
        if options.result:
            options.result.write_text(json.dumps({"checks": stages, "changed": changed, "failed": [
                {"check": task.stage, "name": task.name, "tests": failed_tests(task), "text": summary(task)} for task in broken]}, indent=1))

    def finish(tasks, failed):
        seconds = plans.data.setdefault("seconds", {})
        for task in tasks:
            if task.expect and task.stage not in SLOW and task not in failed:
                seconds.setdefault(task.name.rsplit("-", 1)[0], {}).update(results(task.log))
            elif task.stage == "sim-python" and task not in failed:
                seconds.setdefault("sim-python", {})[f"test_{task.name[11:]}.py"] = round(task.seconds, 1)
        plans.save()
        broken.extend(failed)
        if failed and options.keep_going:
            explain(failed)
        elif failed:
            report()
            explain(failed)
            say(f"\n{len(failed)} failed after {(time.time() - began) / 60:.1f} min.")
            sys.exit(1)

    # Go tests use the installed plugin runtime, and all clients the packages of the web app.
    tasks = installs(files, stages, options.force)
    finish(tasks, run(tasks))
    tasks = clients(stages)
    later = [task for task in tasks if task.stage == "app-view"]  # It takes long, and no other check needs it.
    tasks = [task for task in tasks if task not in later]
    finish(tasks, run(tasks, starts, passes))

    touched = touched_packages(changed, go_packages()) if other and {"go", "race", "sim-go", *SLOW} & set(stages) else None

    def concerned(package):
        return touched is None or package in touched

    tasks, failed = [*later], []
    unlisted = []  # Packages whose tests could not even be listed.
    if "go" in stages:
        everything = [name[len("kami/"):] for name in output("go", "list", "./...").split() if name.startswith("kami/")]
        root = ["."] if "kami" in output("go", "list", "./...").split() else []
        everything, root = [name for name in everything if concerned(name)], [name for name in root if concerned(name)]
        tasks.insert(0, Task("go", "go-vet", "go vet ./...", "go vet -tags sim ./...", "./scripts/check-dependencies.sh", slots=3))
        more, failed = go_tasks("go", root + everything, [], without_slow if part else None, options.force, files, plans)
        tasks, unlisted = tasks + more, unlisted + failed
    if "race" in stages and (options.keep_going or not failed):
        more, failed = go_tasks("race", list(filter(concerned, RACE)), ["-race"], (lambda *some: narrowed(*some, CONCURRENT)) if part else None, options.force, files, plans)
        tasks, unlisted = tasks + more, unlisted + failed
    if "sim-go" in stages and (options.keep_going or not failed):
        if "go" not in stages:
            tasks.append(Task("sim-go", "sim-go-vet", "go vet -tags sim ./...", slots=3))
        more, failed = go_tasks("sim-go", list(filter(concerned, simulated_packages())), ["-tags=sim"], (lambda *some: narrowed(*some, SIMULATED)) if part else None, options.force, files, plans)
        tasks, unlisted = tasks + more, unlisted + failed
    if unlisted:
        finish(unlisted, unlisted)
    if "vulnerabilities" in stages:
        tasks.append(Task("vulnerabilities", "vulnerabilities", "go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./..."))
    first = len(later) + ("go" in stages)  # The slow ones start early, behind the first look at the Go code.
    for name in [name for name in SLOW if name in stages]:
        package, tests, _ = SLOW[name]
        flags = [LIMIT, *(["-count=1"] if options.force else []), *reads(files, unseen_folders(package))]
        times = plans.data.get("seconds", {}).get(f"go-{package.rsplit('/', 1)[1]}", {})
        for number, group in enumerate(groups(tests, 2, times), 1):
            tasks.insert(first, Task(name, f"{name}-{number}", go_group(package, group, flags), expect=group))
    if "kami-prompt" in stages:
        tasks.insert(first, python_task("kami-prompt", "kami_prompt"))
    if "sim-python" in stages:
        tasks += python_tasks(plans)
    elif "sim-quick" in stages:
        tasks += [python_task("sim-quick", name) for name in SIM_QUICK]
    finish(tasks, run(tasks, starts, passes))

    tasks = docker(stages)
    for task in tasks:
        finish([task], run([task], starts, passes))
    del turn
    report()
    if broken:
        say(f"\n{len(broken)} failed after {(time.time() - began) / 60:.1f} min.")
        sys.exit(1)
    say(f"All {mode} checks passed in {(time.time() - began) / 60:.1f} min." if stages else "Nothing to run: these files already passed.")
    try:
        night = json.loads((LOGS / "nightly.json").read_text())
        if not night["passed"]:
            say(f"Note: the nightly run of {night['at']} failed at {night['commit']}. See work/ci/nightly.log.")
    except (FileNotFoundError, ValueError, KeyError):
        pass


if __name__ == "__main__":
    main()
