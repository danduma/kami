#!/usr/bin/env python3
"""Check an owner's change to Kami, in the image of build/Dockerfile.check.

usage: check-change.py RELEASE CHANGED RESULT

RELEASE and CHANGED are folders with the source of the two. It runs the checks that the change can
affect and writes to the file RESULT which parts of Kami have to be built again and what fails that
does not fail in the release. It ends with 0 also when something fails.
"""

import json
import os
from pathlib import Path
import subprocess
import sys

# What is built into the Host and the Controller. The phone and desktop apps come from a release,
# and the simulator and the Docker checks belong to the work on Kami itself.
CHECKS = ["formatting", "plugin-runtime", "web", "go", "slow-home", "slow-plugins", "slow-delivery", "slow-app-refusal", "slow-app-checks", "race", "vulnerabilities"]
# A change to anything else of the Host lies over the image of the release.
WHOLE_HOST = ("build/", "extensions/")
CONTROLLER = ("frontend/", "build/apps/sdk/", "build/Dockerfile.controller", "docs/providers.md", "go.mod", "go.sum")

# The pages, which the desktop app has a copy of its own of.
INTERFACE = ("frontend/index.html", "frontend/public/", "frontend/src/", "frontend/package", "frontend/vite.config.ts", "build/apps/sdk/")


def run(*command, cwd):
    return subprocess.run(command, cwd=cwd, check=True, capture_output=True, text=True).stdout


def checkout(folder):
    if not (folder / ".git").exists():
        run("git", "init", "-q", cwd=folder)
        run("git", "add", "-A", cwd=folder)


def check(folder, other, checks, result):
    result.unlink(missing_ok=True)
    only = [word for name in checks for word in ("--only", name)]
    subprocess.run([sys.executable, "scripts/ci.py", "changed", "--against", other, "--keep-going", "--result", result, *only], cwd=folder)
    return json.loads(result.read_text())


def parts(changed, folder):
    """Which images a change is in. The Host's has the source, so it is always one of them."""
    needs = {os.path.relpath(line, folder) for line in run("go", "list", "-deps", "-f", "{{if not .Standard}}{{.Dir}}{{end}}", "./cmd/controller", "./cmd/buildeci", cwd=folder).splitlines()}
    packages = {os.path.relpath(line, folder) for line in run("go", "list", "-f", "{{.Dir}}", "./...", cwd=folder).splitlines()}

    def controller(name):
        if name.startswith(CONTROLLER):
            return True
        home = os.path.dirname(name) or "."
        while home not in packages and home != ".":
            home = os.path.dirname(home) or "."
        return home in needs and not name.endswith("_test.go") and (home != "." or name.endswith(".go"))

    return {"controller": any(map(controller, changed)), "interface": any(name.startswith(INTERFACE) for name in changed), "wholeHost": any(name.startswith(WHOLE_HOST) for name in changed)}


def named(failures):
    return {(one["check"], test) for one in failures for test in one["tests"] or [one["name"]]}


def fails_twice(first, second):
    """A test that fails only now and then says nothing about the change."""
    return without(second, named(second) - named(first))


def new_failures(now, before):
    """What fails now and did not before. A check that names no test counts as a whole."""
    return without(now, named(before))


def without(failures, known):
    out = []
    for one in failures:
        fresh = [test for test in one["tests"] or [one["name"]] if (one["check"], test) not in known]
        if fresh:
            out.append({"check": one["check"], "tests": fresh, "text": one["text"][:6000]})
    return out


def main():
    release, changed, result = (Path(argument).resolve() for argument in sys.argv[1:])
    for folder in (release, changed):
        checkout(folder)
    here = result.with_name("part.json")
    now = check(changed, release, CHECKS, here)
    failed = now["failed"]
    again = lambda: sorted({one["check"] for one in failed})
    if failed:
        print("Some checks fail. They run once more, to leave out what fails only now and then.", flush=True)
        failed = fails_twice(failed, check(changed, release, again(), here)["failed"])
    if failed:
        print("The same checks run on the release, to tell what is new.", flush=True)
        failed = new_failures(failed, check(release, changed, again(), here)["failed"])
    result.write_text(json.dumps({"changed": now["changed"], **parts(now["changed"], changed), "checks": now["checks"], "failed": failed}, indent=1))
    print(result.read_text(), flush=True)


if __name__ == "__main__":
    main()
