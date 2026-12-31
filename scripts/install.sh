#!/usr/bin/env bash
# Install the Docker deployment without cloning the source repository.
set -euo pipefail

# One place for everybody, whatever folder the terminal is in. macOS guards Desktop, Documents and
# Downloads, and an installation there would wait for an answer on the Mac's screen at each start.
directory="$HOME/kami"
if [[ -f kami/compose.yaml ]]; then directory=kami; fi
chosen=false
update=false
while (($#)); do
  case "$1" in
    --dir) directory="${2:?missing installation directory}" chosen=true; shift 2 ;;
    --update) update=true; shift ;;
    -h|--help)
      echo 'Usage: install.sh [--dir PATH] [--update]'
      echo '  --dir     where to put it; ~/kami if you say nothing'
      echo '  --update  bring new deployment files to an installation; keeps .env and your settings'
      echo 'Prepare local Docker images and deployment files; start with docker compose up -d.'
      exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
for command in curl docker; do
  command -v "$command" >/dev/null || { echo "Install $command first." >&2; exit 1; }
done
# In an installation, the script means that one.
beside="$(dirname "${BASH_SOURCE[0]:-.}")"
if $update && ! $chosen && [[ -f "$beside/compose.yaml" && -f "$beside/.env" ]]; then
  directory="$beside"
fi
if $update && [[ ! -f "$directory/compose.yaml" || ! -f "$directory/.env" ]]; then
  echo "$directory has no installation to update." >&2
  exit 1
fi
docker compose version >/dev/null
docker info >/dev/null
# Runs a command that needs a folder of this computer in Docker, and says after a while why it may
# hang. The command goes on by itself once somebody has answered.
in_docker() {
  local hint=''
  if [[ "$(uname -s)" == Darwin ]]; then
    (
      for _ in {1..15}; do sleep 1; done
      echo "Docker is waiting for $directory. Look at the screen of this Mac: macOS may be asking there" >&2
      echo 'whether Docker may use a folder. After your answer this goes on by itself.' >&2
    ) >/dev/null &
    hint=$!
  fi
  local result=0
  "$@" || result=$?
  if [[ -n "$hint" ]]; then kill "$hint" 2>/dev/null || true; wait "$hint" 2>/dev/null || true; fi
  return "$result"
}
mkdir -p "$directory"
directory="$(cd "$directory" && pwd -P)"
if [[ "$(uname -s)" == Darwin ]]; then
  home="$(cd "$HOME" && pwd -P)"
  case "$directory/" in
    "$home"/Desktop/* | "$home"/Documents/* | "$home"/Downloads/* | "$home/Library/Mobile Documents"/* | "$home"/Library/CloudStorage/* | /Volumes/*)
      echo "Note: macOS guards $directory and can ask on this Mac's screen whether Docker may use it."
      echo 'Until somebody answers, Kami does not start, also after a restart. ~/kami has no such question.' ;;
  esac
fi
temporary="$(mktemp -d "$directory/.install-XXXXXX")"
trap 'rm -rf "$temporary"' EXIT
# The override is useful for mirrors and testing a branch before it reaches main.
source_url="${KAMI_INSTALL_SOURCE:-https://raw.githubusercontent.com/kamiagent/kami/main}"
mkdir -p "$temporary/configs" "$directory/configs"
for file in compose.yaml .env.example configs/default.yaml scripts/install.sh scripts/recover.sh; do
  mkdir -p "$temporary/$(dirname "$file")"
  curl --fail --silent --show-error --location --retry 3 \
    "$source_url/$file" --output "$temporary/$file"
  [[ -s "$temporary/$file" ]] || { echo "Downloaded file is empty: $file" >&2; exit 1; }
done
# An owner's own changes to Compose are in another file, so this one can be replaced. The
# tuning file is theirs.
replaced=" "
had_keeper=false
if $update; then
  replaced=" compose.yaml .env.example install.sh recover.sh "
  if grep -q '^  keeper:' "$directory/compose.yaml"; then had_keeper=true; fi
  cp "$directory/compose.yaml" "$directory/compose.yaml.before"
fi
for file in compose.yaml .env.example configs/default.yaml install.sh recover.sh; do
  target="$directory/$file"
  if [[ -L "$target" || ( -e "$target" && ! -f "$target" ) ]]; then
    echo "Expected a regular deployment file: $target" >&2
    exit 1
  fi
  if [[ ! -f "$target" || "$replaced" == *" $file "* ]]; then
    from="$file" mode=644
    if [[ "$file" == *.sh ]]; then from="scripts/$file" mode=755; fi
    chmod "$mode" "$temporary/$from"
    mv "$temporary/$from" "$target" # As a whole: this script itself may be one of them.
  else
    echo "Kept $target"
  fi
done
if [[ -L "$directory/.env" || ( -e "$directory/.env" && ! -f "$directory/.env" ) ]]; then
  echo 'Choose an installation directory with a regular private .env file.' >&2
  exit 1
fi
if [[ ! -f "$directory/.env" ]]; then
  (umask 077; cp "$directory/.env.example" "$directory/.env"; chmod 600 "$directory/.env")
fi

cd "$directory"
export KAMI_ENV_FILE="$directory/.env" KAMI_CONFIG_FILE="$directory/configs/default.yaml"
# Do not use Compose's interpolated .env values as application credentials.
# Controller reads the original file. Only fixed Compose wiring uses interpolation.
compose=(docker compose --env-file /dev/null)
controller_image="$("${compose[@]}" config controller | awk '
  /^  controller:/ { selected=1; next }
  selected && /^  [^ ]/ { selected=0 }
  selected && $1 == "image:" { print $2; exit }
')"
[[ -n "$controller_image" ]] || { echo 'Compose must define a Controller image.' >&2; exit 1; }
if $had_keeper; then
  # Pulling the others would replace the version that runs, which the owner may have changed.
  # The recovery service updates those, and never itself.
  docker pull "$("${compose[@]}" config --images keeper | grep kami-keeper)"
  echo "Updated $directory"
  printf 'Continue with:\n  cd %q\n  docker compose up -d keeper\nThen look for updates in Kami under Settings, General.\n' "$directory"
  exit 0
fi
while IFS= read -r image; do
  docker pull "$image"
done < <("${compose[@]}" config --images)
mounts=(-v "$directory/.env:/profile.env:ro" -v "$directory/configs/default.yaml:/runtime.yaml:ro")
config_args=(--env-file /profile.env --config /runtime.yaml)
runtime_info="$(in_docker docker run --rm --pull=never "${mounts[@]}" "$controller_image" check --print-runtime "${config_args[@]}")"
if [[ "${runtime_info%%$'\n'*}" != docker ]]; then
  echo 'install.sh prepares Docker only. Follow the separate ECI guide for cloud deployment.' >&2
  exit 1
fi
docker pull "${runtime_info#*$'\n'}"
echo "Prepared $directory"
printf 'Start with:\n  cd %q\n  docker compose up -d\nThen open http://localhost:8080\n' "$directory"
if [[ "$(uname -s)" == Darwin ]]; then
  echo 'After this Mac restarts, Kami is off until somebody signs in and Docker runs. To have it come back by itself: https://github.com/kamiagent/kami/blob/main/docs/manual/install.md#after-a-restart'
fi
# Only a word about it: an installation can also begin small, and Docker's disk can grow later.
free="$(docker run --rm --pull=never --entrypoint df "$controller_image" -Pk / 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }' || true)"
if [[ -n "$free" ]]; then
  printf "Docker's disk has %s GB free. Using Kami takes about 10 GB more over time.\n" "$free"
  if ((free < 35)); then
    echo 'For a Kami that can also change its own program, have 35 GB free. More: https://github.com/kamiagent/kami/blob/main/docs/manual/install.md#room-on-the-disk'
  fi
fi
if grep -q '^  keeper:' compose.yaml; then
  printf 'If Kami ever does not open, http://127.0.0.1:8081 brings it back. Its code:\n  docker compose exec keeper keeper code\n'
fi
