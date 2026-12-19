#!/bin/sh
# Isolated test of the production PostgreSQL + API services. No host ports.
set -eu
cd "$(dirname "$0")/../.."
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export JWT_SECRET="$(openssl rand -hex 32)"
export ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BOOTSTRAP_TOKEN="$(openssl rand -hex 32)"
unset DATABASE_URL METADATA_TLS
export METADATA_CA_FILE='' SOURCE_CA_FILE=''
export SMTP_HOST='' SMTP_USER='' SMTP_PASS='' FRONTEND_URL='http://localhost'
# Compose interpolates the frontend's required TLS settings even for a backend-only run.
export LITABASE_TLS_HOST=localhost LITABASE_TLS_DIR=/unused
project="litabase-smoke-$(openssl rand -hex 8)"
compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.yml -f docker-compose.prod.yml "$@"
}
trap 'compose down -v --remove-orphans' EXIT
compose up --build --wait --wait-timeout 120 backend
compose exec -T backend node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(b=>{if(b.status!=='ok')process.exit(1)})"
compose exec -T backend node -e "const db=require('better-sqlite3')(':memory:'); if(db.prepare('SELECT 1').pluck().get()!==1) process.exit(1); db.close()"
# Verify external mode in a fresh project without provisioning a local DB.
compose down -v --remove-orphans
export DATABASE_URL="postgresql://sample:example@metadata.example.invalid:5432/litabase"
unset POSTGRES_PASSWORD
compose run --rm --no-deps backend node -e "const c=require('./src/config/metadata').metadataConfig(); if (!c.ssl.rejectUnauthorized || new URL(c.connectionString).hostname!=='metadata.example.invalid') process.exit(1)"
test -z "$(compose ps -aq postgres)"
