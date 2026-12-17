#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=$(mktemp -d "${TMPDIR:-/tmp}/litabase-release.XXXXXXXX")
node=node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293
pg=postgres:16-alpine@sha256:20edbde7749f822887a1a022ad526fde0a47d6b2be9a8364433605cf65099416
docker pull "$pg" >&2
docker build --iidfile "$out/backend.id" --build-arg NODE_IMAGE="$node" --target prod backend >&2
docker build --iidfile "$out/frontend.id" -f docker/release/frontend.Dockerfile . >&2
pin() {
  id=$(docker image inspect --format '{{.Id}}' "$2")
  tag="litabase-local/$1:${id#sha256:}"
  docker tag "$2" "$tag"
  echo "$tag"
}
backend=$(pin backend "$(cat "$out/backend.id")")
frontend=$(pin frontend "$(cat "$out/frontend.id")")
postgres=$(pin postgres "$pg")
sed -e "s|@backend@|$backend|" -e "s|@frontend@|$frontend|" -e "s|@postgres@|$postgres|" docker/release/compose.template.yml > "$out/compose.yaml"
docker save -o "$out/images.tar" "$backend" "$frontend" "$postgres"
cp docker/release/start.sh docker/release/recovery.sh docker/release/README.md "$out/"
echo "$out"
