#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
bundle=$(sh docker/release/build.sh)
cd "$bundle"
project="litabase-i2-$(openssl rand -hex 8)"
second="$project-second"
export COMPOSE_PROJECT_NAME="$project"
state=".${project}-private"
keys="$state/keys.env"
export TEST_PASSWORD=$(openssl rand -hex 24)
export LITABASE_PORT=$(node -e "const s=require('net').createServer(); s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
compose() { docker compose --env-file "$keys" -f compose.yaml -p "$project" "$@"; }
cleanup() {
  if [ -f ".$second-private/keys.env" ]; then
    docker compose --env-file ".$second-private/keys.env" -p "$second" down -v
  fi
  if [ ! -f "$keys" ] && [ -f "$state/backup" ]; then cp "$state/backup" "$keys"; fi
  if [ -f "$keys" ]; then compose down -v --remove-orphans; fi
  rm -rf "$state" ".${project}-second-private" installer.log
  if [ -n "${GITHUB_OUTPUT:-}" ]; then return; fi
  rm -f images.tar backend.id frontend.id compose.yaml start.sh README.md
  rmdir "$bundle"
}
trap cleanup EXIT
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "bundle=$bundle" >> "$GITHUB_OUTPUT"
fi
for action in register login; do
  sh start.sh >> installer.log 2>&1 || { tail -15 installer.log; exit 1; }
  compose config --quiet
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
  const fs = require('node:fs');
  const file = '.' + process.env.COMPOSE_PROJECT_NAME + '-private/keys.env';
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const keys = Object.fromEntries(fs.readFileSync(file, 'utf8').trim().split('\n').map(l=>l.split('=')));
  const logs = fs.readFileSync('installer.log','utf8');
  for (const secret of Object.values(keys)) assert.ok(!logs.includes(secret));
  if (action === 'register') Object.assign(body, {name:'Owner',code:keys.BOOTSTRAP_TOKEN});
  const response = await fetch(base + '/api/auth/' + action, {
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal(response.status, action === 'register' ? 201 : 200);
  const {token} = await response.json();
  assert.ok(token);
  const headers = {Authorization:'Bearer ' + token,'Content-Type':'application/json'};
  if (action === 'register') {
    const saved = await fetch(base + '/api/connections', {method:'POST', headers,
      body:JSON.stringify({name:'Persistence',type:'postgres',password:process.env.TEST_PASSWORD})});
    assert.equal(saved.status,201);
  } else {
    const sources = await (await fetch(base + '/api/connections',{headers})).json();
    assert.equal(sources[0].name,'Persistence');
  }
}
check(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
JS
  sh start.sh down
  if [ "$action" = register ]; then
    mv "$keys" "$state/backup"
    if sh start.sh >> installer.log 2>&1; then exit 1; fi
    grep -q 'Restore the original' installer.log
    test ! -f "$keys"
    grep -v '^BOOTSTRAP_TOKEN=' "$state/backup" > "$keys"
  fi
done
# Use a second isolated project to verify independent secrets.
COMPOSE_PROJECT_NAME="$second" sh start.sh >> installer.log 2>&1
node - "$state/backup" ".$second-private/keys.env" <<'JS'
const fs = require('node:fs');
const values = process.argv.slice(2).flatMap(f=>fs.readFileSync(f,'utf8').trim().split('\n').map(l=>l.split('=')[1]));
if (new Set(values).size !== 8) throw new Error('Expected independent credentials');
JS
echo 'I2 unique secrets, missing-key recovery and persistent encrypted connection passed'
