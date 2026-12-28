#!/usr/bin/env bash
# Build and push the multi-platform images from this machine: the Controller, the Host, the
# recovery service (keeper), and the system below the Host (computer), on which changed Hosts
# are built.
# Usage: scripts/publish-images.sh vX.Y.Z [--no-latest]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
version="${1:-}"; latest=true
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: scripts/publish-images.sh vX.Y.Z [--no-latest]" >&2; exit 2; }
case "${2:-}" in '') ;; --no-latest) latest=false ;; *) echo "Unknown option: $2" >&2; exit 2 ;; esac
[[ -z "$(git status --porcelain)" ]] || { echo "Commit or stash your changes before publishing." >&2; exit 1; }
docker buildx version >/dev/null
namespace="${IMAGE_NAMESPACE:-kamiagent}"
roles=(controller computer host keeper)
protocol="$(sed -n 's/.*Version = "\(.*\)"/\1/p' internal/keeper/protocol/protocol.go)"

for role in "${roles[@]}"; do
  image="ghcr.io/$namespace/kami-$role"
  if docker buildx imagetools inspect "$image:$version" >/dev/null 2>&1; then
    echo "$image:$version is already published; choose a new version." >&2; exit 1
  fi
done
# Exactly the commit: the image of the Host has all that it was built from.
clean="$(mktemp -d)"; anonymous="$(mktemp -d)"; trap 'rm -rf "$clean" "$anonymous"' EXIT
git archive HEAD | tar -x -C "$clean"
for role in "${roles[@]}"; do
  file="$role" target=()
  [[ "$role" != computer ]] || file=host target=(--target computer)
  docker buildx build --platform linux/amd64,linux/arm64 --push \
    -f "$clean/build/Dockerfile.$file" ${target[@]+"${target[@]}"} -t "ghcr.io/$namespace/kami-$role:$version" \
    --label "org.opencontainers.image.source=https://github.com/kamiagent/kami" \
    --label "org.opencontainers.image.version=$version" \
    --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
    --label "io.kami.keeper-protocol=$protocol" \
    --label "org.opencontainers.image.licenses=AGPL-3.0-or-later" "$clean"
done
# Move latest only after all of them are published for both architectures.
if [[ "$latest" == true ]]; then
  for role in "${roles[@]}"; do
    image="ghcr.io/$namespace/kami-$role"
    docker buildx imagetools create --tag "$image:latest" "$image:$version"
  done
fi
# An empty Docker configuration checks anonymous access without logging you out.
for role in "${roles[@]}"; do
  DOCKER_CONFIG="$anonymous" docker manifest inspect "ghcr.io/$namespace/kami-$role:$version" >/dev/null ||
    { echo "Published, but kami-$role is not public. Make the package public in its GitHub settings." >&2; exit 1; }
done
echo "Published $version."
