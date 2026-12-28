#!/usr/bin/env bash
# Bring back a Kami that works, with nothing but Docker. For when neither Kami nor its
# recovery page at http://127.0.0.1:8081 opens. Chats, memories and settings stay.
set -euo pipefail

usage() {
  echo "Usage: $(basename "$0") --last-working | --factory [--user NAME] [--yes]"
  echo '  --last-working  the version that worked before the present one'
  echo '  --factory       Kami as it came; added plugins and scheduled tasks are paused'
  echo '  --user NAME     the account, if there is more than one'
  echo '  --yes           do not ask'
}
goal='' user='' ask=true
while (($#)); do
  case "$1" in
    --last-working) goal=last; shift ;;
    --factory) goal=factory; shift ;;
    --user) user="${2:?missing account}"; shift 2 ;;
    --yes) ask=false; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ -n "$goal" ]] || { usage >&2; exit 2; }

directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
[[ -f "$directory/compose.yaml" ]] || directory="$(dirname "$directory")"
cd "$directory"
export KAMI_ENV_FILE="${KAMI_ENV_FILE:-$directory/.env}" KAMI_CONFIG_FILE="${KAMI_CONFIG_FILE:-$directory/configs/default.yaml}"
compose=(docker compose --env-file /dev/null)
fail() { echo "$*" >&2; exit 1; }
docker info >/dev/null 2>&1 || fail 'Docker does not run. Start it first.'

project="$("${compose[@]}" config --format json | sed -n 's/^  "name": "\(.*\)",*$/\1/p')"
controller_image="$("${compose[@]}" config controller | awk '
  /^  controller:/ { selected=1; next }
  selected && /^  [^ ]/ { selected=0 }
  selected && $1 == "image:" { print $2; exit }
')"
[[ -n "$project" && -n "$controller_image" ]] || fail "$directory has no installation of Kami."
volume() { docker volume ls --quiet --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.volume=$1"; }
doors="$(volume keeper-doors)" state="$(volume keeper-data)"
[[ -n "$doors" && -n "$state" ]] || fail 'This installation has no recovery service, so no other version is known.'

if [[ -z "$user" ]]; then
  users="$(docker run --rm --pull=never --entrypoint ls --volume "$doors:/doors:ro" "kami-factory/controller:$project" /doors)"
  [[ "$users" != *$'\n'* && -n "$users" ]] || fail "Name the account with --user:"$'\n'"$users"
  user="$users"
fi
[[ "$user" =~ ^[a-z0-9][a-z0-9_-]{0,63}$ ]] || fail 'This is not the name of an account.'
if [[ "$goal" == factory ]]; then
  host="kami-factory/host:$project" controller="kami-factory/controller:$project"
  what='the factory version. Added plugins and scheduled tasks will be paused'
else
  host="kami-last/host:$user" controller="kami-last/controller:$user"
  what='the last working version'
fi
for image in "$host" "$controller"; do
  docker image inspect "$image" >/dev/null 2>&1 || fail "The image $image is not there."
done
if docker run --rm --pull=never --entrypoint cat --volume "$state:/state:ro" "kami-factory/controller:$project" /state/state.json | grep -q '"phase": *"restoring"'; then
  fail 'Your data was being put back and is not whole yet. Start the recovery service, which ends that: docker compose up -d keeper'
fi

echo "This stops the Kami of \"$user\" and starts $what."
echo 'Chats, memories and settings stay.'
if $ask; then
  read -r -p 'Continue? [y/N] ' answer
  [[ "$answer" == [yY]* ]] || { echo 'Nothing was changed.'; exit 0; }
fi

# The recovery service must not work on the same containers meanwhile.
"${compose[@]}" stop keeper controller >/dev/null 2>&1 || true
for container in $(docker ps --all --quiet --filter label=io.kami.component=host --filter "label=io.kami.deployment-id=$user"); do
  docker stop --time 20 "$container" >/dev/null
  docker rm "$container" >/dev/null
done
if [[ "$(docker image inspect --format '{{.Id}}' "$host")" == "$(docker image inspect --format '{{.Id}}' "kami-factory/host:$project")" ]]; then
  docker rmi "kami-mine/host:$user" >/dev/null 2>&1 || true # Other names keep the image.
else
  docker tag "$host" "kami-mine/host:$user"
fi
docker tag "$controller" "$controller_image"
if [[ "$goal" == factory ]]; then
  docker run --rm --pull=never --entrypoint sh --volume "kami-$user-data:/data" "$host" -c \
    'mkdir -p /data/.dsh/storages && touch /data/.dsh/storages/safe-start'
fi
# The service reads this when it starts, and allows the Host to start.
docker run --rm --pull=never --entrypoint sh --volume "$doors:/doors" "$controller" -c \
  'echo "$1" > "/doors/.recovered-$2" && rm -f "/doors/.hold-$2"' sh "$goal" "$user"

"${compose[@]}" up --detach --wait controller
"${compose[@]}" exec -T controller controller host start --user "$user" --env-file /config/deployment.env --config /runtime.yaml >/dev/null
"${compose[@]}" up --detach keeper || echo 'The recovery service does not start. Kami works without it.' >&2
echo 'Kami runs again. Open it as usual.'
