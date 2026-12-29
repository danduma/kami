#!/usr/bin/env bash
# Checks that private files on this computer cannot get into the public repository or an image:
# saved chats and mail, keys, sign-ins and local settings. AGENTS.md says how often.
# --if-due does nothing when it passed less than a week ago.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
stamp=work/ci/private-check
if [[ "${1:-}" == --if-due && -n "$(find "$stamp" -mtime -7 2>/dev/null)" ]]; then exit 0; fi
problems=0
say() { echo "private files: $*" >&2; problems=1; }

for path in work/any .local/any .cache/any .go-harness/any .omniharness/any .ultrapowers/any sim/runs/any sim/.cache/any .env prod.env \
  configs/local.yaml any.token any.p8 any.p12 any.jks any.keystore any.log .credentials.yaml; do
  git check-ignore -q --no-index "$path" || say ".gitignore no longer covers $path"
done
for path in work .local .git .omniharness .ultrapowers; do
  grep -qx "$path" .dockerignore || say ".dockerignore no longer covers $path"
done
# The image of the Host has the whole build context in it, so what Git ignores may not be there.
built="$(python3 scripts/image-context.py)" || say "ignored by Git, but .dockerignore lets it into an image: $built"
# Ignoring does nothing for a file that Git has already.
tracked="$(git ls-files -ci --exclude-standard)"
[[ -z "$tracked" ]] || say "ignored, but in Git all the same: $tracked"
# Files that are nowhere ignored, and look like a copy of an account or a key.
loose="$(git ls-files -co --exclude-standard | grep -iE '\.(sqlite3?|db|mbox|eml|pem|key)$|(^|/)(client_secret|google-token|mailbox|conversation\.json)|-reference/' || true)"
[[ -z "$loose" ]] || say "look at these before any commit: $loose"

[[ $problems == 0 ]] || exit 1
mkdir -p work/ci && touch "$stamp"
echo "Private files are kept out of Git and of the images."
