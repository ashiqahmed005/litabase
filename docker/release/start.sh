#!/bin/sh
# Local release launcher. Never source the env file or print credentials.
set -eu
umask 077
cd "$(dirname "$0")"
case "${1:-up}" in up|down|check|backup|restore) ;; *) echo 'Usage: sh start.sh [up|down|check|backup FILE|restore FILE]' >&2; exit 1 ;; esac
project=${COMPOSE_PROJECT_NAME:-litabase}
case "$project" in
  [!a-z0-9]*|*[!a-z0-9_-]*) echo 'Invalid Compose project name' >&2; exit 1 ;;
esac
state=".${project}-private"
recover() {
  echo "Startup stopped. Restore the original $state/keys.env from backup. Never regenerate keys for existing data." >&2
  exit 1
}
[ ! -L "$state" ] || recover
mkdir -p "$state"
chmod 700 "$state"
mkdir "$state/lock" 2>/dev/null || { echo "Check for another installer or stale $state/lock" >&2; exit 1; }
trap 'rm -f "$state/lock/new" "$state/lock/dump"; rmdir "$state/lock"' EXIT
keys="$state/keys.env"
[ ! -L "$keys" ] || recover
unset POSTGRES_PASSWORD JWT_SECRET ENCRYPTION_KEY BOOTSTRAP_TOKEN
if [ ! -f "$keys" ]; then
  [ "${1:-up}" = up ] || recover
  volumes=$(docker volume ls --format '{{.Name}}')
  if [ -e "$state/initialized" ] || printf '%s\n' "$volumes" | grep -Fxq "${project}_metadata"; then
    recover
  fi
  if [ -e .env ]; then
    echo "Found .env. Review the release guide and migrate operator keys before startup." >&2
    exit 1
  fi
  for key in POSTGRES_PASSWORD JWT_SECRET ENCRYPTION_KEY BOOTSTRAP_TOKEN; do
    value=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#value}" = 64 ] || exit 1
    printf '%s=%s\n' "$key" "$value"
  done > "$state/lock/new"
  mv "$state/lock/new" "$keys"
fi
chmod 600 "$keys"
# Only literal hex values are accepted. Compose must never expand a secret.
awk -F= '
  NF != 2 || $1 !~ /^(POSTGRES_PASSWORD|JWT_SECRET|ENCRYPTION_KEY|BOOTSTRAP_TOKEN)$/ ||
    length($2) != 64 || $2 ~ /[^0-9a-fA-F]/ || seen[$1]++ || used[$2]++ { exit 1 }
  END { if (!seen["POSTGRES_PASSWORD"] || !seen["JWT_SECRET"] || !seen["ENCRYPTION_KEY"]) exit 1 }
' "$keys" || recover
if [ "${1:-up}" = up ] && [ ! -e "$state/initialized" ]; then
  grep -q '^BOOTSTRAP_TOKEN=' "$keys" || recover
fi
compose() { docker compose --env-file "$keys" -p "$project" -f compose.yaml "$@"; }
case "${1:-up}" in
  check|backup|restore)
    . ./recovery.sh
    ;;
  up)
    if [ -e "$state/restore-pending" ]; then
      echo 'Restore incomplete. Use a fresh project for recovery.' >&2
      exit 1
    fi
    if [ -e "$state/initialized" ] && ! docker volume inspect "${project}_metadata" >/dev/null 2>&1; then
      echo 'Metadata volume unavailable. Check the Docker context or restore a backup into a new project.' >&2
      exit 1
    fi
    docker load -i images.tar
    # Provision storage before starting the API. A failed health wait can
    # leave detached containers running and able to accept writes.
    if [ ! -e "$state/initialized" ]; then
      compose create --pull never --no-build postgres
      docker volume inspect "${project}_metadata" >/dev/null
      touch "$state/initialized"
    fi
    compose up -d --wait --wait-timeout 150 --pull never --no-build
    echo "Open http://127.0.0.1:${LITABASE_PORT:-8080} and use BOOTSTRAP_TOKEN from $keys for the first admin."
    ;;
  down) compose down ;;
esac
