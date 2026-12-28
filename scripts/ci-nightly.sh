#!/usr/bin/env bash
# The nightly run of every check (macOS). Usage: scripts/ci-nightly.sh install|uninstall|run
#   install    run every night at 04:30, or when the computer next wakes
#   uninstall  stop doing that
#   run        run now: everything with Docker, or without it when Docker is not running
# The outcome is in .cache/ci/nightly.json and nightly.log. A failure also shows a notification.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
label=local.kami.nightly-checks
plist="$HOME/Library/LaunchAgents/$label.plist"
case "${1:-}" in
install)
  mkdir -p .cache/ci "$(dirname "$plist")"
  # launchd starts with almost no PATH, so keep the folders that the tools are in now.
  path="$(for tool in go node python3 rg uv docker git; do dirname "$(command -v "$tool")"; done | awk '!seen[$0]++' | paste -sd: -)"
  python3 - "$plist" "$label" "$PWD" "$path:/usr/bin:/bin:/usr/sbin:/sbin" <<'PY'
import plistlib, sys
plist, label, root, path = sys.argv[1:]
with open(plist, "wb") as file:
    plistlib.dump({
        "Label": label,
        "ProgramArguments": ["/usr/bin/caffeinate", "-i", "/bin/bash", f"{root}/scripts/ci-nightly.sh", "run"],
        "WorkingDirectory": root,
        "EnvironmentVariables": {"PATH": path},
        "StartCalendarInterval": {"Hour": 4, "Minute": 30},
        "StandardOutPath": f"{root}/.cache/ci/nightly.log",
        "StandardErrorPath": f"{root}/.cache/ci/nightly.log",
        "Nice": 5,
    }, file)
PY
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "Every check runs at 04:30 each night. Stop with: scripts/ci-nightly.sh uninstall"
  ;;
uninstall)
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$plist"
  ;;
run)
  mkdir -p .cache/ci
  mode=full
  docker info >/dev/null 2>&1 || mode=fast
  commit="$(git rev-parse --short HEAD)"
  uncommitted="$(git status --porcelain | wc -l | tr -d ' ')"
  echo "== $(date '+%F %T')  $mode at $commit with $uncommitted uncommitted files"
  passed=true
  ./scripts/ci.sh "$mode" --force || passed=false
  printf '{"passed": %s, "mode": "%s", "at": "%s", "commit": "%s", "uncommitted": %s}\n' \
    "$passed" "$mode" "$(date '+%F %H:%M')" "$commit" "$uncommitted" > .cache/ci/nightly.json.new
  mv .cache/ci/nightly.json.new .cache/ci/nightly.json
  if [[ "$passed" == false ]]; then
    osascript -e 'display notification "See .cache/ci/nightly.log" with title "Kami: the nightly checks failed"' >/dev/null 2>&1 || true
    exit 1
  fi
  ;;
*) echo "usage: scripts/ci-nightly.sh install|uninstall|run" >&2; exit 2 ;;
esac
