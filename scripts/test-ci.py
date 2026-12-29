#!/usr/bin/env python3
"""Test how scripts/ci.py chooses checks, and that the client checks name every folder they read."""

import importlib.util
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("ci", ROOT / "scripts" / "ci.py")
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


spec = importlib.util.spec_from_file_location("image_context", ROOT / "scripts" / "image-context.py")
image_context = importlib.util.module_from_spec(spec)
spec.loader.exec_module(image_context)


def reads(stage, name):
    files = ci.Files.__new__(ci.Files)
    files.names = [name]
    return bool(files.of(ci.READS[stage]))


class Choosing(unittest.TestCase):
    def check(self, name, *wanted):
        self.assertEqual({stage for stage in ci.READS if reads(stage, name)} - set(ci.DOCKER), set(wanted), name)

    def test_checks_of_a_file(self):
        everything_go = ("formatting", "web", "go", "race", "sim-go", "sim-python", "kami-prompt", "vulnerabilities")
        self.check("docs/agents.md")
        self.check("AGENTS.md")
        self.check("frontend/src/App.tsx", "ci-self", "web", "mobile", "desktop")
        self.check("mobile/src/Chat.tsx", "ci-self", "web", "mobile", "desktop")
        self.check("scripts/client-release-config.cjs", "ci-self", "desktop", "go", "race", "sim-go", "sim-python", "kami-prompt")
        self.check("sim/tests/test_run.py", "sim-python", "sim-quick")
        self.check("internal/host/host.go", *everything_go)
        self.check("internal/apps/runtime.go", *everything_go, "mobile", "desktop", "business-apps")
        self.check("internal/company/papers.go", *everything_go, "business-apps")
        self.check("internal/host/prompts/kami.md", "go", "race", "sim-go", "sim-python", "kami-prompt")
        self.check("internal/host/persistent_home.go", *everything_go, "slow-home")
        self.check("internal/apps/check_runtime.mjs", "web", "mobile", "desktop", "go", "race", "sim-go", "sim-python", "kami-prompt", "slow-app-checks", "slow-app-refusal")
        self.check("mobile/modules/app-view/ios/AppPage.swift", "ci-self", "web", "mobile", "app-view", "desktop")

    def test_what_only_the_everyday_run_has_is_part_of_a_whole_check(self):
        self.assertEqual(set(ci.WITHIN["go"]), set(ci.SLOW))  # They are among the tests of their packages then.
        self.assertTrue(set(sum(ci.WITHIN.values(), [])) <= set(ci.EVERYDAY) <= set(ci.READS))

    def test_slow_tests_and_their_files_exist(self):
        for name, (package, tests, files) in ci.SLOW.items():
            code = "".join(file.read_text() for file in (ROOT / package).glob("*_test.go"))
            for test in tests:
                self.assertIn(f"func {test}(", code, name)
            for file in files:
                self.assertTrue((ROOT / file).exists(), file)
            self.assertEqual(ci.without_slow(package, [*tests, "TestOther"]), ["TestOther"])
            # A change to a slow test itself always runs it.
            for test in tests:
                home = next(file for file in (ROOT / package).glob("*_test.go") if f"func {test}(" in file.read_text())
                self.assertTrue(reads(name, str(home.relative_to(ROOT))), home)
        for name in ci.SIM_QUICK:
            self.assertTrue((ROOT / f"sim/tests/test_{name}.py").exists(), name)

    def test_a_script_runs_only_the_packages_that_use_it_again(self):
        self.assertIn("extensions/", ci.unseen_folders("internal/plugins"))
        self.assertIn("frontend/tests/", ci.unseen_folders("internal/apps"))
        self.assertEqual(ci.unseen_folders("harness/memory"), ())

    def test_a_check_is_told_once_when_it_starts_and_passes(self):
        heard = []
        ci.LOGS.mkdir(parents=True, exist_ok=True)
        tasks = [ci.Task("two", "test-ci-1", "true"), ci.Task("two", "test-ci-2", "true"), ci.Task("bad", "test-ci-3", "false"), ci.Task("bad", "test-ci-4", "true")]
        said, ci.say = ci.say, lambda *words: None
        try:
            failed = ci.run(tasks, lambda stage: heard.append(("starts", stage)), lambda stage: heard.append(("passes", stage)))
        finally:
            ci.say = said
            for task in tasks:
                task.log.unlink()
        self.assertEqual([task.name for task in failed], ["test-ci-3"])
        self.assertEqual(sorted(heard), [("passes", "two"), ("starts", "bad"), ("starts", "two")])

    def test_a_change_runs_only_the_packages_that_it_can_reach(self):
        packages = {"kami/a": ("a", set()), "kami/b": ("b", {"kami/a"}), "kami/c": ("c", {"kami/b", "fmt"}), "kami/d": ("d", set())}
        with mock.patch.object(ci, "unseen_folders", lambda folder: ("extensions/",) if folder == "d" else ()):
            self.assertEqual(ci.touched_packages(["b/testdata/page.html"], packages), {"b", "c"})
            self.assertEqual(ci.touched_packages(["a/a.go"], packages), {"a", "b", "c"})
            self.assertEqual(ci.touched_packages(["extensions/sdk/index.mjs"], packages), {"d"})
            self.assertEqual(ci.touched_packages(["docs/a.md"], packages), set())
            self.assertEqual(ci.touched_packages(["go.mod"], packages), {"a", "b", "c", "d"})

    def test_what_failed_is_named(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(ci, "LOGS", Path(folder)):
            task = ci.Task("go", "go")
            task.log.write_text("--- FAIL: TestOne (0.00s)\n    --- FAIL: TestOne/part (0.00s)\nFAIL\nFAIL\tkami/a\t0.1s\nok  \tkami/b\t0.1s\n"
                                "FAIL\tkami/c [build failed]\n✖ a page opens (12.5ms)\n")
            self.assertEqual(ci.failed_tests(task), ["a page opens", "kami/a TestOne", "kami/c"])

    def test_only_what_a_change_breaks_is_its_fault(self):
        spec = importlib.util.spec_from_file_location("check_change", Path(__file__).with_name("check-change.py"))
        change = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(change)
        def failure(*tests, check="go"):
            return {"check": check, "name": check + "-1", "tests": list(tests), "text": "why"}
        first, second = [failure("a One", "a Shaky"), failure(check="formatting")], [failure("a One", "b Shaky"), failure(check="formatting")]
        both = change.fails_twice(first, second)
        self.assertEqual([one["tests"] for one in both], [["a One"], ["formatting-1"]])
        self.assertEqual(change.new_failures([{**one, "name": "x"} for one in both], [failure("a One")])[0]["check"], "formatting")
        self.assertEqual(change.fails_twice(first, []), [])

    def test_a_change_makes_new_pages_for_the_phone_only_if_it_reaches_them(self):
        spec = importlib.util.spec_from_file_location("check_change", Path(__file__).with_name("check-change.py"))
        change = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(change)
        for name, there in (("mobile/src/topics/ChatRow.tsx", True), ("frontend/src/topics/rowTime.ts", True), ("build/apps/sdk/kit.js", True),
                            ("frontend/src/apps/cacheContext.tsx", True), ("frontend/src/topics/ChatRow.tsx", False), ("frontend/src/self/self.css", False),
                            ("mobile/tests/topics.test.ts", False), ("internal/host/server.go", False)):
            self.assertEqual(change.on_phone([name], ROOT), there, name)

    def test_a_summary_says_why(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(ci, "LOGS", Path(folder)):
            task = ci.Task("go", "go")
            task.log.write_text("--- FAIL: TestOne (0.00s)\n    one_test.go:12: the reason\nharness/a.go:3:4: undefined: b\n" + "noise\n" * 40)
            self.assertIn("the reason", ci.summary(task))
            self.assertIn("undefined: b", ci.summary(task))

    def test_two_checkouts_differ_in_these_files(self):
        with tempfile.TemporaryDirectory() as folder:
            sides = [Path(folder) / name for name in ("one", "two")]
            for side in sides:
                side.mkdir()
                subprocess.run(["git", "init", "-q", side], check=True)
                (side / "same").write_text("same")
                (side / "other").write_text(side.name)
            (sides[0] / "new").write_text("new")
            self.assertEqual(ci.Files(sides[0]).differing(ci.Files(sides[1])), ["new", "other"])

    def test_groups_lose_no_test(self):
        tests = [f"Test{number}" for number in range(50)]
        made = ci.groups(tests, 4, {"Test7": 90, "Test8": 40})
        self.assertEqual(sorted(sum(made, [])), sorted(tests))
        self.assertEqual(len(made), 4)
        self.assertEqual(made, ci.groups(list(reversed(tests)), 4, {"Test7": 90, "Test8": 40}))
        self.assertEqual(ci.groups(["TestA"], 4, {}), [["TestA"]])

    def test_short_runs_keep_the_tests_for_concurrency_and_simulated_time(self):
        for package in ("internal/host", "internal/apps"):
            names = [name for file in (ROOT / package).glob("*_test.go") for name in re.findall(r"^func (Test\w+)", file.read_text(), re.M)]
            for pattern in (ci.CONCURRENT, ci.SIMULATED):
                kept = ci.narrowed(package, names, pattern)
                self.assertTrue(0 < len(kept) < len(names), package)

    def test_race_and_big_packages_exist(self):
        for package in {*ci.RACE, *ci.BIG}:
            self.assertTrue(any((ROOT / package).glob("*.go")), package)

    def test_clients_name_what_they_read(self):
        for stage, folder in (("web", "frontend"), ("mobile", "mobile"), ("desktop", "desktop")):
            files = ci.Files()
            for name in files.of([f"{folder}/"]):
                path = ROOT / name
                # Browser journeys are not part of the checks.
                if path.suffix not in (".ts", ".tsx", ".cjs", ".mjs", ".js") or "/scripts/" in name or not path.is_file():
                    continue
                if "/tests/" in name and ".test." not in name:
                    continue
                for link in re.findall(r"""['"]((?:\.\./)+[^'"\s]+)['"]""", path.read_text()):
                    target = (path.parent / link).resolve()
                    if not target.is_relative_to(ROOT):
                        continue
                    there = str(target.relative_to(ROOT))
                    if "node_modules" in there or not files.of([there, there + "/"]):  # not in the checkout
                        continue
                    with self.subTest(file=name, reads=there):
                        self.assertTrue(reads(stage, there) or reads(stage, there + "/"), f"add {there} to the files of {stage} in scripts/ci.py")


class Context(unittest.TestCase):
    def test_a_later_rule_takes_something_back(self):
        listed = image_context.rules("# a note\n**/node_modules\n**/*.p8\ndocs/*\n!docs/*.md\n!docs/manual\nmobile/ios\n")
        for path in ("node_modules/a", "mobile/node_modules/a/b.js", "keys/one.p8", "one.p8", "docs/plans/a.md", "mobile/ios/x"):
            self.assertTrue(image_context.left_out(path, listed), path)
        for path in ("docs/agents.md", "docs/manual/en/a.md", "mobile/src/ios/x", "one.p8.go"):
            self.assertFalse(image_context.left_out(path, listed), path)

    def test_a_kept_file_in_a_folder_that_is_left_out_is_found(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ("docs/manual/a.md", "docs/plans/a.md", "docs/b.md", "other/node_modules/c"):
                path = Path(folder) / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("")
            listed = image_context.rules("**/node_modules\ndocs/*\n!docs/*.md\n!docs/manual\n")
            self.assertEqual(sorted(image_context.context(folder, listed)), ["docs/b.md", "docs/manual/a.md"])


if __name__ == "__main__":
    unittest.main()
