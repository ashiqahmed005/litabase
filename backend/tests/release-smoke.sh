#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
bundle=$(sh docker/release/build.sh)
cd "$bundle"
project="litabase-i2-$(openssl rand -hex 8)"
second="$project-second"
restore="$project-restore"
export COMPOSE_PROJECT_NAME="$project"
state=".${project}-private"
keys="$state/keys.env"
export TEST_PASSWORD=$(openssl rand -hex 24)
export LITABASE_PORT=$(node -e "const s=require('net').createServer(); s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
compose() { docker compose --env-file "$keys" -f compose.yaml -p "$project" "$@"; }
cleanup() {
  if [ -f ".$restore-private/keys.env" ]; then
    docker compose --env-file ".$restore-private/keys.env" -p "$restore" down -v
  fi
  if [ -f ".$second-private/keys.env" ]; then
    docker compose --env-file ".$second-private/keys.env" -p "$second" down -v
  fi
  if [ ! -f "$keys" ] && [ -f "$state/backup" ]; then cp "$state/backup" "$keys"; fi
  if [ -f "$keys" ]; then compose down -v --remove-orphans; fi
  rm -rf ".$restore-private" backup.lita .smoke-sessions "$state" ".${project}-second-private" installer.log
  if [ -n "${GITHUB_OUTPUT:-}" ]; then return; fi
  rm -f images.tar backend.id frontend.id compose.yaml start.sh recovery.sh README.md
  rmdir "$bundle"
}
trap cleanup EXIT
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "bundle=$bundle" >> "$GITHUB_OUTPUT"
fi
check_ui() {
  action=$1
  node - "$action" <<'JS'
const assert = require('node:assert/strict');
async function check(action) {
  const base = 'http://127.0.0.1:' + process.env.LITABASE_PORT;
  const html = await (await fetch(base)).text();
  assert.match(html, /<title>Litabase<\/title>/);
  const script = new URL(html.match(/src="([^"]+\.js)"/)[1], base);
  assert.equal(script.origin, base);
  assert.match((await fetch(script)).headers.get('content-type'), /javascript/);
  const sdk = await fetch(base + '/sdk/litabase-embed.js');
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
  assert.equal(sdk.headers.get('access-control-allow-origin'), '*');
  assert.match(await sdk.text(), /mountDashboard/);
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
  const sessions = '.smoke-sessions';
  if (process.env.COMPOSE_PROJECT_NAME === process.env.RESTORE_PROJECT) {
    const saved = fs.readFileSync(sessions, 'utf8').trim().split('\n');
    assert.equal(saved.length, 2);
    for (const previous of saved) {
      const me = await fetch(base + '/api/auth/me', {headers:{Authorization:'Bearer ' + previous}});
      assert.equal(me.status, 401);
    }
  } else if (action === 'login') {
    fs.appendFileSync(sessions, token + '\n', {mode:0o600});
  }
  const headers = {Authorization:'Bearer ' + token,'Content-Type':'application/json'};
  if (action === 'register') {
    const saved = await fetch(base + '/api/connections', {method:'POST', headers,
      body:JSON.stringify({name:'Persistence',type:'postgres',password:process.env.TEST_PASSWORD})});
    assert.equal(saved.status,201);
    async function post(path,body) {
      const result = await fetch(base + '/api/' + path,{method:'POST',headers,body:JSON.stringify(body)});
      assert.ok(result.ok, path + ' failed ' + result.status);
      return result.json();
    }
    const progress = await post('setup/source',{sample:true,project:'Sample',authorize:true});
    const dashboard = await post('setup/finish',{connection:progress.connection_id,schema:'main',table:'orders'});
    await post('schedules',{name:'Review after recovery',dashboard_id:dashboard.dashboard_id,
      cron_expression:'0 0 1 1 *',recipients:['test@example.org']});
  } else {
    const sources = await (await fetch(base + '/api/connections',{headers})).json();
    assert.ok(sources.some(c=>c.name==='Persistence'));
    assert.equal(sources.length,2);
    const get = async path => (await fetch(base + '/api/' + path,{headers})).json();
    const progress = await get('setup');
    const dashboard = await get('dashboards/' + progress.dashboard_id);
    const widget = dashboard.widgets[0];
    const executed = await fetch(base + '/api/queries/' + widget.query_id + '/run',{
      method:'POST',headers,body:JSON.stringify({widget_id:widget.id})});
    assert.deepEqual((await executed.json()).rows,[[18]]);
    const schedules = await get('schedules');
    assert.equal(schedules.length,1);
    assert.equal(schedules[0].is_active, process.env.COMPOSE_PROJECT_NAME !== process.env.RESTORE_PROJECT);
  }
}
check(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
JS
}
export RESTORE_PROJECT="$restore"
for action in register login; do
  sh start.sh >> installer.log 2>&1 || { tail -15 installer.log; exit 1; }
  compose config --quiet
  check_ui "$action"
  if [ "$action" = login ]; then
    sh start.sh backup backup.lita
    compose exec -T postgres psql -U litabase -d litabase -v ON_ERROR_STOP=1 -c 'UPDATE users SET session_version=session_version+1'
    check_ui login
    if sh start.sh restore backup.lita >> installer.log 2>&1; then exit 1; fi
  fi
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
COMPOSE_PROJECT_NAME="$second" sh start.sh down
# Only remove the disposable second installation's volume.
docker volume rm "${second}_metadata" >/dev/null
if COMPOSE_PROJECT_NAME="$second" sh start.sh >> installer.log 2>&1; then exit 1; fi
grep -q 'Metadata volume unavailable' installer.log
mkdir -m 700 ".$restore-private"
cp "$keys" ".$restore-private/keys.env"
COMPOSE_PROJECT_NAME="$restore" sh start.sh restore backup.lita
COMPOSE_PROJECT_NAME="$restore" sh start.sh >> installer.log 2>&1
COMPOSE_PROJECT_NAME="$restore" check_ui login
echo 'I4 fresh volume recovery, encrypted credential verification, pinned result and paused delivery passed'
echo 'I2 unique secrets, missing-key recovery and persistent encrypted connection passed'
