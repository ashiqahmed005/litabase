# Litabase

A lightweight self-hosted BI dashboard inspired from metabase. Connect to your databases, write SQL queries, build dashboards with charts, and schedule automated email reports — all from a single web UI.

[![CI](https://github.com/ashiqahmed005/litabase/actions/workflows/ci.yml/badge.svg)](https://github.com/ashiqahmed005/litabase/actions/workflows/ci.yml)
[![Docker](https://github.com/ashiqahmed005/litabase/actions/workflows/docker.yml/badge.svg)](https://github.com/ashiqahmed005/litabase/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen?logo=node.js&logoColor=white)](https://nodejs.org)
[![Last commit](https://img.shields.io/github/last-commit/ashiqahmed005/litabase)](https://github.com/ashiqahmed005/litabase/commits/main)
[![Open issues](https://img.shields.io/github/issues/ashiqahmed005/litabase)](https://github.com/ashiqahmed005/litabase/issues)

---

## Features

- **Multi-database connections** — PostgreSQL, MySQL, SQLite, ClickHouse
- **SQL editor** — write and run ad-hoc queries with live results
- **Visual query builder** — assemble SELECTs with filters, aggregates, GROUP BY, and sorting without writing SQL; hand off to the editor to run
- **Saved queries** — name, describe, and reuse queries across dashboards
- **Data models** — save reusable SQL datasets with optional field lists, shared with authorized connection users and reopenable in the editor
- **Dashboards** — drag-and-drop widget grid with bar, line, pie, scatter, and table charts
- **Embedding SDK** — mount signed, read-only dashboards in host applications with a zero-dependency browser module and custom element
- **Scheduled reports** — cron-based email delivery with HTML + CSV attachments
- **Threshold alerts** — monitor a saved query revision and email the owner when a numeric condition first becomes true
- **Role-based access** — Admin / Editor / Viewer permissions
- **Encrypted credentials** — connection passwords stored with AES-256-GCM
- **Security hardening** — rate limiting, Helmet headers, strict CORS allowlist, and schema-validated request bodies

MySQL connections with TLS enabled must use a DNS hostname whose certificate identity matches that name. TLS connections configured with an IP literal are rejected because the pinned `mysql2` driver skips IP identity verification; non-TLS IP connections remain supported.

---

## Architecture

```
litabase/
├── backend/                Node.js / Express API
│   └── src/
│       ├── app.js          Express app (helmet · CORS allowlist · routes)
│       ├── server.js       Entry point (env check → migrate → report/alert schedulers → listen)
│       ├── config/         Production environment validation
│       ├── controllers/    Business logic — one file per domain
│       ├── repositories/   All SQL — one file per domain entity
│       ├── routes/         HTTP verb + auth + rate limit + validation wiring
│       ├── services/       crypto · emailer · queryRunner · report/alert schedulers
│       ├── connectors/     read-only SQL connector registry and shared driver contract
│       ├── middleware/     auth (JWT) · rateLimit · validate · asyncHandler
│       ├── validation/     Joi schemas for request bodies
│       ├── errors/         Typed AppError subclasses
│       └── db/             Pool, migration, schema.sql
│
├── frontend/               Vanilla JS, no framework dependencies
│   ├── sdk/                Browser embedding SDK (ES module, zero dependencies)
│   └── js/
│       ├── framework/      Signals, reactive Component base class
│       ├── core/           Router, HTTP client, DOM builder (h()), store, sqlBuilder
│       ├── ui/             Modal, Toast, state elements
│       ├── components/     DashboardGrid, QueryList, …
│       └── features/       auth · connections · editor · builder · queries · models · dashboard · schedules · alerts · widgets
│
├── examples/embed-sample/  Runnable host application for the embedding SDK
├── docker-compose.yml       Base Compose config
├── docker-compose.dev.yml   Dev overrides (native node + hot-reload)
├── docker-compose.prod.yml  Prod overrides (Docker-only, nginx frontend)
└── dev.sh                   One-command local dev startup
```

---

## Quick start (local development)

### Prerequisites

- **Node.js** ≥ 20
- **Docker** (for PostgreSQL — no local install needed)
- **npm** ≥ 10

### 1 — Clone and start

```bash
git clone https://github.com/ashiqahmed005/litabase.git
cd litabase
chmod +x dev.sh
./dev.sh
```

`dev.sh` handles everything:

- Starts two PostgreSQL containers via Docker Compose:
  - `postgres` (port **5432**) — the app database
  - `example-db` (port **5433**) — a seeded e-commerce store for exploring queries
- Copies `backend/.env.example` → `backend/.env` if none exists
- Installs npm dependencies for backend and frontend (skipped if already fresh)
- Starts the Express backend (`localhost:3000`) and the Vite dev server (`localhost:5173`)

```
  ✓ Frontend    http://localhost:5173
  ✓ Backend     http://localhost:3000
  ✓ Postgres    localhost:5432  (app DB)
  ✓ Example DB  localhost:5433  host=localhost port=5433
                                db=shop user=demo_reader pass=demo
  i API proxy   /api → :3000 (via Vite)

  Ctrl+C         stop Node processes
  ./dev.sh stop  also stop Docker containers
```

### 2 — Configure the backend

`backend/.env` is created automatically from the example. Open it and set your values:

```dotenv
PORT=3000
NODE_ENV=development

# Allowed browser origin for CORS (localhost dev origins are allowed automatically)
FRONTEND_URL=http://localhost:5173

DATABASE_URL=postgresql://litabase:devpassword@localhost:5432/litabase

JWT_SECRET=your-super-secret-jwt-key-change-this
JWT_EXPIRES_IN=7d

# Email (optional — needed for scheduled reports and threshold alerts)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
# Optional private relay CA; added to the system trust roots.
# For Docker Compose, place the PEM in ./docker/ca and use the container path.
# SMTP_CA_FILE=/run/litabase-ca/smtp-relay-ca.pem
SMTP_USER=your@email.com
SMTP_PASS=your-app-password
EMAIL_FROM=Litabase <your@email.com>

# 32-character key for AES-256 encryption of DB connection passwords
ENCRYPTION_KEY=32-char-secret-key-change-this!!
```

### 3 — Register the first user

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f5f0538514b10eadcf7a3ad84fae0e39405d8c1f608fa7cac3d01fc40a435070 -->

For a fresh database, generate a private setup code with `openssl rand -hex 32`. Set it as `BOOTSTRAP_TOKEN` in `backend/.env` for `./dev.sh` and restart the backend. If you run the backend with development Compose, set it in the project root `.env` or export it before starting Compose. The Compose API is published at `127.0.0.1:3000`.

Open `http://localhost:5173` and enter the token in **Invitation or administrator setup code** when registering. After claiming the instance, remove the token and restart or recreate the backend. Later registrations require an invitation.

<!-- /coderabbit-ai-generated:v1 -->

---

## Try the sample project

After registering or signing in as an administrator, choose **Try sample data**
during setup or **Open sample project** from the dashboards toolbar. Litabase
opens an isolated project backed by 18 synthetic Q1 2026 sales orders in
memory, with a curated dashboard containing metrics, line/bar/pie charts, a
status table, a detail table, explanatory notes, and working filters. No
external database, email, AI provider, script, or additional container is
needed. Use the sample banner to connect your own database, reset the sample,
or remove it; reset and removal never touch user projects or connections.

## Try the example database

For a demo volume created before the read-only login was added, apply `example-db/reader.sql` once as the demo database owner.

The dev stack includes a pre-seeded PostgreSQL store (`db=shop`, `user=demo_reader`, `pass=demo`, `port=5433`). After starting:

1. Go to **Connections → New Connection**, enter the credentials above.
2. Open the **SQL Editor**, select the connection, and run any query.
3. See `example-db/example-queries.sql` for ready-made queries (revenue by category, top customers, inventory levels, etc.).

## Try the ClickHouse analytics demo

ClickHouse is optional so it does not add another service or port to the normal dev startup. Run:

```bash
./dev.sh --clickhouse
```

This starts the normal development stack plus a local ClickHouse server on `127.0.0.1:8123`. Its synthetic `analytics` database contains 10,000 customers, 1,000 products, and 250,000 sales records. The seed runs the first time the `clickhouse_demo_data` volume is created.

Add the connection in **Connections → New Connection**:

| Setting | Value |
|---|---|
| Type | ClickHouse |
| Host | `localhost` |
| Port | `8123` |
| Database | `analytics` |
| Username | `demo_reader` |
| Password | `demo` |
| TLS | Off |

The account has `SELECT` access to the demo database. Example analytics queries are in [`clickhouse-demo/example-queries.sql`](clickhouse-demo/example-queries.sql). To change the local integration-test admin password, set `CLICKHOUSE_DEMO_ADMIN_PASSWORD` before starting; the default is `litabase-demo-admin`. The existing ClickHouse integration suite can use the demo server with:

```bash
env -u NODE_ENV \
CLICKHOUSE_TEST_URL=http://127.0.0.1:8123 \
CLICKHOUSE_TEST_DATABASE=analytics \
CLICKHOUSE_TEST_USER=litabase_admin \
CLICKHOUSE_TEST_PASSWORD=${CLICKHOUSE_DEMO_ADMIN_PASSWORD:-litabase-demo-admin} \
npm --prefix backend test -- --runInBand tests/connectors/clickhouse.integration.test.js
```

To create a ready-made dashboard from the sample data, start Litabase with `./dev.sh --clickhouse`, register or sign in as an administrator, then run this from the repository root:

```bash
printf 'Litabase admin email: '
read -r LITABASE_EMAIL
printf 'Litabase admin password: '
read -r -s LITABASE_PASSWORD
printf '\n'
LITABASE_EMAIL="$LITABASE_EMAIL" LITABASE_PASSWORD="$LITABASE_PASSWORD" node clickhouse-demo/create-dashboard.mjs
setup_status=$?
unset LITABASE_PASSWORD
if [ "$setup_status" -ne 0 ]; then exit "$setup_status"; fi
```

The script creates or reuses the `ClickHouse Demo` connection, four saved queries, and a `ClickHouse Sales Demo` dashboard with revenue trend, category revenue, regional sales, and sales-status widgets. It leaves existing dashboards untouched. The API URL defaults to `http://localhost:3000/api`; set `LITABASE_API_URL` or `CLICKHOUSE_DEMO_HOST` if your local setup uses different addresses.

Stop all development containers, including the optional ClickHouse service, with `./dev.sh stop`.

---

## Embedding SDK

Signed dashboard embeds ship with a zero-dependency browser SDK at
[`frontend/sdk/litabase-embed.js`](frontend/sdk/litabase-embed.js).
The frontend build publishes it at `/sdk/litabase-embed.js`; the bundled Nginx
serves that public asset with `Access-Control-Allow-Origin: *` so host pages can
import it cross-origin. Host applications can also copy or bundle the single ES
module and serve it from their own origin. It validates signed links before
mounting and renders the authorized dashboard in a least-privilege iframe
sandbox with `referrerpolicy="no-referrer"`.

```html
<div id="dashboard"></div>
<script type="module">
  import { mountDashboard } from 'https://litabase.example.com/sdk/litabase-embed.js';

  const mounted = mountDashboard(document.getElementById('dashboard'), {
    link: signedEmbedLink, // https://litabase.example.com/embed/<grant>/<dashboard>#<token>
    allowedOrigins: ['https://litabase.example.com'],
    title: 'Authorized dashboard',
    height: 720,
  });

  // Later: mounted.destroy()
</script>
```

The module also registers the `<litabase-dashboard>` custom element:

```html
<litabase-dashboard
  link="https://litabase.example.com/embed/..."
  allowed-origins="https://litabase.example.com"
  title="Authorized dashboard"
  height="720"
></litabase-dashboard>
```

Or pass structured credentials with `mountDashboard(container, { baseUrl, grantId,
dashboardId, token, allowedOrigins, title, height, loading })`/the matching
attributes (`allowed-origins` is whitespace-separated). The SDK rejects
non-HTTPS base origins (localhost HTTP is allowed for local development),
invalid UUIDs, malformed tokens, credentials in URLs, and query parameters.
Pass `allowedOrigins` in host applications to pin which Litabase origins are
accepted instead of mounting an arbitrary valid-looking link. It never writes the
token to browser storage or query parameters; the embed shell keeps the token
only in the frame URL fragment and removes it from the address bar before
requesting data. Mounts wait for an origin- and source-checked ready handshake
from the embed shell before emitting `litabase-load` with `{ grantId,
dashboardId }`. Invalid custom-element configuration, a shell load failure, or an
error response emits `litabase-error` with `{ message, ... }` and calls `onError`
when supplied.

Only exact HTTPS origins listed in `EMBED_ALLOWED_ORIGINS` can frame a signed
dashboard. See [`examples/embed-sample`](examples/embed-sample) for a runnable
sample host application that renders an authorized dashboard.

---

## Running tests

### Backend (Jest)

```bash
cd backend
npm test                 # run all tests
npm run test:watch       # watch mode
npm run test:coverage    # run with v8 coverage report
```

Coverage is collected for `controllers/`, `repositories/`, `middleware/`, `errors/`, and `services/`. Routes and the server entry point are excluded (integration-layer, covered by CI).

### Frontend (Vitest)

```bash
cd frontend
npm test                 # run all tests
npm run test:watch       # watch mode
npm run test:coverage    # run with v8 coverage report
```

Coverage is collected for `js/core/`, `js/framework/`, and `js/ui/`. Feature and component files are excluded (require E2E).

---

## Production deployment

### Docker Compose

Generate a `.env` with fresh, random secrets (recommended; it refuses to overwrite
an existing file and writes it with mode 600):

```bash
sh scripts/init-env.sh --frontend-url https://your-domain.example.com
```

Back the file up: without `ENCRYPTION_KEY`, stored connection passwords cannot be
decrypted. Never reuse the example values from `.env.example`. Or set the variables
yourself:

```bash
# Required env vars — set in shell or a .env file at the project root
export POSTGRES_PASSWORD=<strong-password>
export JWT_SECRET=<64-char-random-string>
# Generate once on a fresh install and persist securely
export ENCRYPTION_KEY=$(openssl rand -hex 32)
export BOOTSTRAP_TOKEN=$(openssl rand -hex 32)
export FRONTEND_URL=https://your-domain.example.com
# Optional: exact HTTPS parent origins that may frame signed dashboards.
# Leave unset to keep embed routes non-frameable.
# export EMBED_ALLOWED_ORIGINS="https://reports.example.com https://portal.example.com"
export SMTP_HOST=smtp.example.com
export SMTP_USER=reports@example.com
export SMTP_PASS=<smtp-password>
export EMAIL_FROM="Litabase <reports@example.com>"

# Build frontend static files
cd frontend && npm ci && npm run build && cd ..

# Start all services (postgres, backend, nginx)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

For an external metadata database, use a dedicated PostgreSQL application database with migration rights. Set `DATABASE_URL` and `METADATA_TLS=verify`; set `METADATA_CA_FILE` when a private CA is required. Back up existing metadata and preserve the matching `ENCRYPTION_KEY` first. The external database does not automatically receive the bundled database's data. Start only backend and frontend with `--no-deps`:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d --no-deps backend frontend
```

For the bundled stack, leave `DATABASE_URL` unset.

Services started:

| Service | Description |
|---|---|
| `postgres` | PostgreSQL 16, internal only — no exposed port |
| `backend` | Node.js API on port 3000 (internal) |
| `frontend` | Nginx serving `frontend/dist/`, proxying `/api` to backend |

The bundled Nginx config at `docker/nginx.conf` listens for plain HTTP on port
80; it does not terminate TLS. Production Compose publishes that port on all
host interfaces, so restrict it to trusted clients. For a reverse proxy on the
same host, use Docker Compose 2.24.4 or newer and the included
[`docker-compose.proxy.example.yml`](docker-compose.proxy.example.yml) override.
Its `!override` replaces the base port mapping so the frontend is reachable
only from the local proxy on port 8080:

```yaml
services:
  frontend:
    ports: !override
      - "127.0.0.1:8080:80"
```

Start the stack with
`docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.proxy.example.yml up -d`.
For a remote proxy, allow port 80 only from that proxy at the firewall. Public
clients must use the separately configured HTTPS proxy.

To enable signed embeds, set `EMBED_ALLOWED_ORIGINS` to exact HTTPS origins,
for example `https://portal.example.com https://reports.example.com`. The
bundled Nginx applies those origins only to `/embed/`; normal application pages
remain non-frameable. With the variable unset, no embed grant can be issued
and `/embed/` requests fail closed. If you replace the bundled Nginx config or
use another reverse proxy, configure the same per-grant frame policy there and
keep other application routes non-frameable.

This change removes the unused `443:443` mapping because bundled Nginx does
not listen for TLS. If you have replaced its config with one that does listen
on 443, preserve that mapping in a Compose override before recreating the
frontend, or complete the HTTPS proxy migration first. See the
[internal Docker bundle guide](docker/release/README.md) for the separately
packaged self-hosted release, including its limitations, backup and recovery
instructions.

Keep the backend port private so public traffic reaches it through Nginx. Nginx replaces `X-Forwarded-For` with its view of the client address. If another proxy sits in front of Nginx, configure Nginx's [real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html) to accept client addresses only from that proxy, and have that proxy sanitize the header. Otherwise, clients behind it share a rate limit bucket.

### Docker image (GHCR)

CI publishes the backend image to GitHub Container Registry on every push to `main` and on version tags. For a Git tag `v1.2.3`, the published semver tag is `1.2.3`:

```bash
docker pull ghcr.io/ashiqahmed005/litabase/backend:main
docker pull ghcr.io/ashiqahmed005/litabase/backend:1.2.3
```

---

## Security

- **Encrypted credentials** — connection passwords are encrypted with AES-256-GCM; boot fails fast in production if `ENCRYPTION_KEY` is missing or shorter than 32 chars
- **Rate limiting** — login/register: 20 per 15 min · query runs: 60/user/min · metadata (tables/columns/test): 120/user/min — all tunable via env
- **Security headers** — Helmet with a strict Content-Security-Policy (`default-src 'self'`, no framing, no objects)
- **CORS** — explicit origin allowlist from `FRONTEND_URL`; no wildcard fallback, unknown origins get no CORS headers
- **Request validation** — Joi schemas on every write endpoint (400 with field-level error messages, unknown keys stripped)
- **Access control** — JWT auth with Admin/Editor/Viewer roles enforced per route

---

## API reference

The [API reference](API.md) documents authentication, all registered endpoints,
role and grant requirements, request examples, query filters, and common errors.
All API routes are served below `/api`.

---

## CI / CD

| Workflow | Trigger | What it does |
|---|---|---|
| **CI** | Push / PR → `main` | Backend tests + coverage · Frontend tests + coverage + build |
| **Docker** | Push → `main` or `v*.*.*` tag | Build backend image, push to GHCR |
| **Release** | Push `v*.*.*` tag | Verify version/changelog, run upgrade smoke test, create GitHub release |

See [RELEASING.md](./RELEASING.md) for the maintainer release process and
[UPGRADING.md](./UPGRADING.md) for operator upgrade, backup, migration and
rollback steps. Migration changes can be checked locally with
`cd backend && npm run test:upgrade`.

To rehearse a fresh production Compose installation, run
`sh backend/tests/clean-install.sh` with Git, Node.js, OpenSSL, Docker, and
Docker Compose available. It archives the committed `HEAD` revision (pass a
commit SHA as an argument to check another revision; uncommitted edits are not
included), builds an isolated stack, checks the frontend through Nginx and the
health endpoint, claims the first admin through the API, then removes only its
temporary Compose project and volumes. This checks API onboarding; it does not
perform a browser walkthrough.

Dependabot opens weekly batched PRs for npm (backend + frontend) and GitHub Actions version updates.

---

## Environment variable reference

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Secret used to sign JWTs |
| `JWT_EXPIRES_IN` | No | Token expiry (default `7d`) |
| `ENCRYPTION_KEY` | Yes | At least 32 bytes, used for AES-256 |
| `PORT` | No | API listen port (default `3000`) |
| `NODE_ENV` | No | `development` or `production` |
| `FRONTEND_URL` | Prod | Allowed browser origin(s) for CORS, comma-separated. **Required in production** — localhost dev origins are allowed automatically |
| `TRUST_PROXY` | No | Set to `1` only when the backend is reachable through a single trusted proxy that replaces `X-Forwarded-For` |
| `AUTH_RATE_LIMIT_MAX` | No | Login/register attempts per 15 min (default `20`) |
| `QUERY_RATE_LIMIT_MAX` | No | Query runs per user per minute (default `300`) |
| `ALERT_MUTATION_RATE_LIMIT_MAX` | No | Alert create/update/delete requests per user per 15 min (default `20`) |
| `AGENT_RATE_LIMIT_MAX` | No | MCP agent requests per grant per minute (default `120`) |
| `METADATA_RATE_LIMIT_MAX` | No | Tables/columns calls per user per minute (default `120`) |
| `EMBED_ALLOWED_ORIGINS` | No | Space-separated HTTPS origins allowed to frame signed dashboard embeds. Unset means embedding remains non-frameable. |
| `EMBED_QUERY_RATE_LIMIT_MAX` | No | Embedded widget query requests per capability per minute (default `300`) |
| `EMBED_ACCESS_RATE_LIMIT_MAX` | No | Embedded dashboard API requests per client IP per minute (default `120`) |
| `SMTP_HOST` | No* | SMTP server for scheduled report emails |
| `SMTP_PORT` | No | SMTP submission port (default `587`); relay must support STARTTLS and present a trusted certificate for `SMTP_HOST` |
| `SMTP_CA_FILE` | No | Optional PEM CA certificate accessible to the backend; added to system roots for a private SMTP relay |
| `SMTP_USER` | No* | SMTP username |
| `SMTP_PASS` | No* | SMTP password |
| `EMAIL_FROM` | No* | From address on report emails |

*Required only if you use scheduled reports or threshold alerts.

---

## Community

- **Contributing:** see [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, checks and pull request rules.
- **Security:** report vulnerabilities privately as described in [SECURITY.md](./SECURITY.md). Do not open public issues for them.
- **Conduct:** participation is governed by the [Code of Conduct](./CODE_OF_CONDUCT.md).
- **Changes:** see the [CHANGELOG](./CHANGELOG.md).

---

## License

MIT

### Visual regression tests

With Docker running, run these commands from the repository root in a POSIX shell.

```sh
cd frontend
npm ci
npm run test:visual
```

Playwright checks the production build in Chromium at desktop and mobile sizes.
Login, registration and the dashboard list use fixed API responses and a fixed
clock. No database or credentials are required. The first run downloads the
Linux amd64 Playwright image. Keep its version in `visual/run.sh` aligned with
`@playwright/test`.

To inspect failures from the frontend directory, run
`npx playwright show-report playwright-report/visual`. CI uploads the report
with screenshot differences and traces on failure. For intentional UI changes,
run `npm run test:visual:update`, review the changed PNGs in
`visual/screenshots/`, and commit them alongside the UI changes.

## Internal Docker bundle

See the [I1 release guide](docker/release/README.md) for a Docker-only target installation, offline image loading and persistence checks.
