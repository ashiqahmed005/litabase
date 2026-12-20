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
│   └── js/
│       ├── framework/      Signals, reactive Component base class
│       ├── core/           Router, HTTP client, DOM builder (h()), store, sqlBuilder
│       ├── ui/             Modal, Toast, state elements
│       ├── components/     DashboardGrid, QueryList, …
│       └── features/       auth · connections · editor · builder · queries · models · dashboard · schedules · alerts · widgets
│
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

## Try the example database

For a demo volume created before the read-only login was added, apply `example-db/reader.sql` once as the demo database owner.

The dev stack includes a pre-seeded PostgreSQL store (`db=shop`, `user=demo_reader`, `pass=demo`, `port=5433`). After starting:

1. Go to **Connections → New Connection**, enter the credentials above.
2. Open the **SQL Editor**, select the connection, and run any query.
3. See `example-db/example-queries.sql` for ready-made queries (revenue by category, top customers, inventory levels, etc.).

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

```bash
# Required env vars — set in shell or a .env file at the project root
export POSTGRES_PASSWORD=<strong-password>
export JWT_SECRET=<64-char-random-string>
# Generate once on a fresh install and persist securely
export ENCRYPTION_KEY=$(openssl rand -hex 32)
export BOOTSTRAP_TOKEN=$(openssl rand -hex 32)
export FRONTEND_URL=https://your-domain.example.com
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

The nginx config is at `docker/nginx.conf`. Mount TLS certificates or put a reverse proxy (Caddy, Traefik) in front for HTTPS.

Keep the backend port private so public traffic reaches it through Nginx. Nginx replaces `X-Forwarded-For` with its view of the client address. If another proxy sits in front of Nginx, configure Nginx's [real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html) to accept client addresses only from that proxy, and have that proxy sanitize the header. Otherwise, clients behind it share a rate limit bucket.

### Docker image (GHCR)

CI publishes the backend image to GitHub Container Registry on every push to `main` and on version tags:

```bash
docker pull ghcr.io/your-org/litabase/backend:main
docker pull ghcr.io/your-org/litabase/backend:v1.2.3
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

All endpoints (except `/api/auth/register` and `/api/auth/login`) require:

```
Authorization: Bearer <token>
```

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/auth/register` | — | First admin or invited user |
| POST | `/api/auth/invitations` | Admin | Issue invitation |
| PUT | `/api/auth/grants` | Admin | Grant or revoke access |
| POST | `/api/auth/login` | — | Log in, receive JWT |
| GET | `/api/auth/me` | Any | Current user profile |
| GET | `/api/connections` | Admin/Editor | List connections |
| POST | `/api/connections` | Admin | Create connection |
| POST | `/api/connections/:id/test` | Admin/Editor | Test connectivity |
| PUT | `/api/connections/:id` | Admin | Update connection |
| DELETE | `/api/connections/:id` | Admin | Delete connection |
| GET | `/api/queries` | Admin/Editor | List saved queries |
| GET | `/api/queries/history` | Any | Current user's latest 50 saved/ad-hoc run outcomes (metadata only) |
| GET | `/api/queries/:id` | Admin/Editor | Get query |
| POST | `/api/queries/run` | Admin/Editor | Run ad-hoc SQL |
| POST | `/api/queries` | Admin/Editor | Save a query |
| PUT | `/api/queries/:id` | Admin/Editor | Update query |
| DELETE | `/api/queries/:id` | Admin/Editor | Delete query |
| POST | `/api/queries/:id/run` | Any | Run saved query |
| GET | `/api/models` | Admin/Editor | List data models for currently granted connections |
| GET | `/api/models/:id` | Admin/Editor | Get a data model for a currently granted connection |
| POST | `/api/models` | Admin/Editor | Save a data model on a granted connection |
| PUT | `/api/models/:id` | Admin/Editor | Update a data model you own (admins: any on granted connections) |
| DELETE | `/api/models/:id` | Admin/Editor | Delete a data model you own (admins: any on granted connections) |
| GET | `/api/dashboards` | Any | List dashboards |
| GET | `/api/dashboards/:id` | Any | Dashboard + widgets |
| POST | `/api/dashboards` | Admin/Editor | Create dashboard |
| PUT | `/api/dashboards/:id` | Admin/Editor | Update dashboard |
| DELETE | `/api/dashboards/:id` | Admin/Editor | Delete dashboard |
| POST | `/api/dashboards/:id/widgets` | Admin/Editor | Add widget |
| PUT | `/api/dashboards/:id/widgets/:wid` | Admin/Editor | Update widget |
| DELETE | `/api/dashboards/:id/widgets/:wid` | Admin/Editor | Remove widget |
| GET | `/api/schedules` | Admin/Editor | List authorized schedules |
| POST | `/api/schedules` | Admin/Editor | Create schedule |
| PUT | `/api/schedules/:id` | Admin/Editor | Update schedule |
| DELETE | `/api/schedules/:id` | Admin/Editor | Delete schedule |
| POST | `/api/schedules/:id/run` | Admin/Editor | Trigger manually |
| GET | `/api/alerts` | Admin/Editor | List alerts (editors see their own) |
| POST | `/api/alerts` | Admin/Editor | Create an alert on an authorized saved query |
| PUT | `/api/alerts/:id` | Admin/Editor | Update or pause an alert you own (admins can manage all) |
| DELETE | `/api/alerts/:id` | Admin/Editor | Delete an alert you own (admins can manage all) |
| GET | `/api/health` | — | Compatibility health check |
| GET | `/api/health/live` | — | Process liveness |
| GET | `/api/health/ready` | — | Metadata database readiness |
| GET | `/api/admin/diagnostics` | Admin | Redacted runtime and migration status |

---

## CI / CD

| Workflow | Trigger | What it does |
|---|---|---|
| **CI** | Push / PR → `main` | Backend tests + coverage · Frontend tests + coverage + build |
| **Docker** | Push → `main` or `v*.*.*` tag | Build backend image, push to GHCR |
| **Release** | Push `v*.*.*` tag | Create GitHub release with auto-generated notes |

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
| `QUERY_RATE_LIMIT_MAX` | No | Query runs per user per minute (default `60`) |
| `ALERT_MUTATION_RATE_LIMIT_MAX` | No | Alert create/update/delete requests per user per 15 min (default `20`) |
| `METADATA_RATE_LIMIT_MAX` | No | Tables/columns calls per user per minute (default `120`) |
| `SMTP_HOST` | No* | SMTP server for scheduled report emails |
| `SMTP_PORT` | No | SMTP submission port (default `587`); relay must support STARTTLS and present a trusted certificate for `SMTP_HOST` |
| `SMTP_CA_FILE` | No | Optional PEM CA certificate accessible to the backend; added to system roots for a private SMTP relay |
| `SMTP_USER` | No* | SMTP username |
| `SMTP_PASS` | No* | SMTP password |
| `EMAIL_FROM` | No* | From address on report emails |

*Required only if you use scheduled reports or threshold alerts.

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
