#!/bin/sh
# Focused upgrade smoke test against a disposable PostgreSQL container.
# Uses synthetic data and credentials only.
set -eu
cd "$(dirname "$0")/.."

for tool in docker node openssl; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "error: $tool is required for the upgrade smoke test" >&2
    exit 1
  }
done
[ -d node_modules/pg ] || {
  echo "error: run npm ci in backend/ before the upgrade smoke test" >&2
  exit 1
}

password="$(openssl rand -hex 24)"
container="$(docker run -d --rm -e "POSTGRES_PASSWORD=$password" -p 127.0.0.1::5432 postgres:16-alpine)"
cleanup() {
  if [ -n "${container:-}" ]; then
    docker stop -t 1 "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

i=0
while [ "$i" -lt 60 ]; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  [ "$i" -lt 60 ] || {
    echo "error: disposable PostgreSQL did not become ready" >&2
    exit 1
  }
  sleep 0.5
done

port="$(docker port "$container" 5432/tcp | sed 's/.*://')"
base_url="postgresql://postgres:$password@127.0.0.1:$port"

DATABASE_URL="$base_url/postgres" node <<'JS'
const { Client } = require('pg');
(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('CREATE DATABASE legacy_upgrade');
    await client.query('CREATE DATABASE project_migration');
  } finally {
    await client.end();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
JS

export NODE_ENV=test
export FRONTEND_URL=http://127.0.0.1
export JWT_SECRET="$(openssl rand -hex 32)"
export ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BOOTSTRAP_TOKEN="$(openssl rand -hex 32)"
export METADATA_TLS=disable
export DOTENV_CONFIG_PATH=/dev/null
export EMBED_ALLOWED_ORIGINS=https://parent.example

echo 'Checking legacy metadata upgrade and rollback...'
DATABASE_URL="$base_url/legacy_upgrade" node tests/upgrade-check.js
echo 'Checking project-schema upgrade, retry and restore...'
DATABASE_URL="$base_url/project_migration" node tests/project-upgrade-check.js
echo 'Upgrade smoke test passed.'
