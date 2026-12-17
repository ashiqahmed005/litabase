#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
bundle=$(sh docker/release/build.sh)
cd "$bundle"
docker load -i images.tar
project="litabase-i1-$(openssl rand -hex 8)"
export POSTGRES_PASSWORD=$(openssl rand -hex 32)
export TEST_PASSWORD=$(openssl rand -hex 24)
export JWT_SECRET=$(openssl rand -hex 32)
export ENCRYPTION_KEY=$(openssl rand -hex 32)
export BOOTSTRAP_TOKEN=$(openssl rand -hex 32)
export LITABASE_PORT=$(node -e "const s=require('net').createServer(); s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
compose() { docker compose --env-file /dev/null -f compose.yaml -p "$project" "$@"; }
cleanup() {
  compose down -v --remove-orphans
  if [ -n "${GITHUB_OUTPUT:-}" ]; then return; fi
  rm -f images.tar backend.id frontend.id compose.yaml
  rmdir "$bundle"
}
trap cleanup EXIT
compose config --quiet
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "bundle=$bundle" >> "$GITHUB_OUTPUT"
fi
for action in register login; do
  compose up --wait --wait-timeout 150 --pull never --no-build
  node - "$action" <<'JS'
const assert = require('node:assert/strict');
async function check(action) {
  const base = 'http://127.0.0.1:' + process.env.LITABASE_PORT;
  const html = await (await fetch(base)).text();
  assert.match(html, /<title>Litabase<\/title>/);
  const script = new URL(html.match(/src="([^"]+\.js)"/)[1], base);
  assert.equal(script.origin, base);
  assert.match((await fetch(script)).headers.get('content-type'), /javascript/);
  const body = {email:'owner@example.org', password:process.env.TEST_PASSWORD};
  if (action === 'register') Object.assign(body, {name:'Owner',code:process.env.BOOTSTRAP_TOKEN});
  const response = await fetch(base + '/api/auth/' + action, {
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal(response.status, action === 'register' ? 201 : 200);
  assert.ok((await response.json()).token);
}
check(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
JS
  compose down
  unset BOOTSTRAP_TOKEN
done
echo 'I1 offline load, registration and login after recreation passed'
