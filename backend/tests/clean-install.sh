#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
rev=$(git rev-parse --verify "${1:-HEAD}^{commit}")
start=$(date +%s)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
git archive "$rev" > "$dir/source.tar"
cd "$dir"
tar xf source.tar
echo "Installing $rev"
# Exclude operator configuration and all checkout-local environment files.
env -i HOME="$HOME" PATH="$PATH" sh -eu <<'INSTALL'
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export JWT_SECRET=$(openssl rand -hex 32)
export ENCRYPTION_KEY=$(openssl rand -hex 32)
export BOOTSTRAP_TOKEN=$(openssl rand -hex 32)
(cd frontend && npm ci --no-audit && npm run build)
printf 'services:\n  frontend:\n    ports: !reset []\n' > isolated.yml
project="litabase-i0-$(openssl rand -hex 8)"
compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.yml -f docker-compose.prod.yml -f isolated.yml "$@"
}
trap 'compose down -v --remove-orphans --rmi local' EXIT
compose up --build --wait --wait-timeout 120
compose exec -T backend node <<'JS'
const assert = require('node:assert/strict');
async function check() {
  const base = 'http://frontend';
  const page = await (await fetch(base)).text();
  assert.match(page, /<title>Litabase<\/title>/);
  for (const ext of ['js', 'css']) {
    const path = page.match(new RegExp('(?:src|href)="([^"]+\\.' + ext + ')"'))?.[1];
    assert.ok(path);
    const url = new URL(path, base);
    assert.equal(url.origin, base);
    const asset = await fetch(url);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), ext === 'js' ? /javascript/ : /css/);
  }
  assert.equal((await (await fetch(base + '/api/health')).json()).status, 'ok');
  const response = await fetch(base + '/api/auth/register', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({email:'owner@example.org', name:'Owner',
      code:process.env.BOOTSTRAP_TOKEN, password:require('crypto').randomBytes(24).toString('hex')})
  });
  assert.equal(response.status, 201);
  const {token} = await response.json();
  const admin = await fetch(base + '/api/admin', {headers:{Authorization:'Bearer ' + token}});
  assert.equal(admin.status, 200);
  assert.equal((await admin.json()).accounts.length, 1);
}
check().catch(error => { console.error(error); process.exitCode = 1; });
JS
INSTALL
echo "Clean installation passed in $(($(date +%s)-start))s"
