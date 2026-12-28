#!/usr/bin/env python3
"""List what an image build would take from this checkout although Git ignores it.

The image of the Host has the whole build context as the source of Kami, so an ignored file, such
as a sign-in or a saved chat, must not be in it. It ends with 1 if there is one.
"""

import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def rules(text):
    """The lines of a .dockerignore as (keeps, expression). The last one that fits a path counts."""
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        keeps, line = line.startswith("!"), line.lstrip("!").strip("/")
        expression = ""
        for part in re.split(r"(\*\*/|\*\*|\*|\?)", line):
            expression += {"**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]"}.get(part, re.escape(part))
        out.append((keeps, re.compile(expression + r"(?:/.*)?")))
    return out


def left_out(path, listed):
    out = False
    for keeps, expression in listed:
        if expression.fullmatch(path):
            out = not keeps
    return out


def context(root, listed):
    """Every file that Docker gets. A folder is entered if something in it may be kept."""
    kept = [expression.pattern for keeps, expression in listed if keeps]
    for folder, folders, files in os.walk(root):
        relative = os.path.relpath(folder, root)
        at = "" if relative == "." else relative + "/"
        folders[:] = [name for name in folders if not left_out(at + name, listed) or any(pattern.startswith(re.escape(at + name + "/")) for pattern in kept)]
        yield from (at + name for name in files if not left_out(at + name, listed))


def main():
    listed = rules((ROOT / ".dockerignore").read_text())
    files = "\0".join(context(ROOT, listed))
    ignored = subprocess.run(["git", "check-ignore", "--stdin", "-z", "--no-index"], cwd=ROOT, input=files, capture_output=True, text=True).stdout
    names = [name for name in ignored.split("\0") if name]
    for name in names[:40]:
        print(name)
    if len(names) > 40:
        print(f"and {len(names) - 40} more")
    sys.exit(1 if names else 0)


if __name__ == "__main__":
    main()
