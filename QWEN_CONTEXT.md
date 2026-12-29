# Litabase — Project Context for Agents

Repository: `/Users/ashiq/interview_practice/litabase`

This file is the onboarding brief for AI agents working on Litabase. Read it before acting, then inspect the code you are changing. For implementation work, also read `AGENTS.md`, `README.md`, and `API.md`.

## What Litabase Is

Litabase is a lightweight, MIT-licensed, self-hosted BI dashboard (Metabase-inspired). It lets a self-hosted team connect databases, write and save SQL, build dashboards, and deliver scheduled reports.

Core capabilities:

- Database connections: PostgreSQL, MySQL, SQLite, ClickHouse.
- SQL editor with live results, schema browsing, and a visual query builder.
- Saved queries, reusable data models, calculated metrics.
- Dashboards with bar, line, pie, scatter, and table widgets.
- Scheduled email reports (HTML + CSV) and threshold alerts.
- Signed embeddable dashboards with origin allowlisting.
- Auth: JWT with Admin / Editor / Viewer roles; first user claims the install with `BOOTSTRAP_TOKEN`; later signups are invitation-only.
- Connection passwords encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`).
- Metadata stored in PostgreSQL.

Accepted scope decision (ADR-001, 2026-12-21): Litabase v1 is per-install self-hosted only. Shared-hosted multi-tenant SaaS is out of scope. Do not add tenant IDs or cross-tenant isolation code.

## Stack

Backend:

- Node.js >= 20, Express 5, Joi validation, helmet, CORS allowlist, express-rate-limit, node-cron, nodemailer.
- Drivers: `pg`, `mysql2`, `better-sqlite3`, `@clickhouse/client`.
- Tests: Jest + Supertest.

Frontend:

- Vanilla JavaScript ES modules with no framework, built with Vite.
- CodeMirror 6 for SQL editing, Chart.js for charts, SortableJS for drag-and-drop, dayjs, Fuse.js.
- Custom signals/reactive Component layer under `frontend/js/framework` and core utilities under `frontend/js/core`.
- Tests: Vitest + jsdom. Lint: ESLint. Visual tests: Playwright (local only, requires Docker).

Metadata database: PostgreSQL.

## Repository Layout

```
backend/src/
  app.js              Express app wiring
  server.js           Entry point (env check, migrate, schedulers, listen)
  config/             Production environment validation
  routes/             HTTP route + auth + rate limit + validation wiring
  controllers/        Business logic per domain
  repositories/       All metadata SQL, one file per entity
  services/           crypto, emailer, query runner, report/alert schedulers
  connectors/         Read-only SQL connector registry and driver contract
  middleware/         auth (JWT), rateLimit, validate, asyncHandler
  validation/         Joi schemas
  errors/             Typed AppError subclasses
  db/                 Pool, migration, schema.sql

frontend/js/
  framework/          Signals and reactive Component base
  core/               Router, HTTP client, DOM builder h(), store, sqlBuilder
  ui/                 Modal, Toast, state elements
  components/         Shared components (DashboardGrid, QueryList, ...)
  features/           auth, connections, editor, builder, queries, models,
                      dashboard, schedules, alerts, widgets

docs/                 Design/review docs and QA scripts
API.md                API reference
README.md             Product + setup + testing + deployment guide
AGENTS.md             Agent routing rules
.agents/skills/       Litabase specialist skills
```

## Common Commands

From the repository root unless noted:

```bash
./dev.sh                         # postgres :5432, example-db :5433, backend :3000, frontend :5173
./dev.sh --clickhouse            # also starts ClickHouse demo on 127.0.0.1:8123
./dev.sh stop                    # stop Node processes and Docker containers

npm test --prefix backend       # Jest backend suite (run with NODE_ENV unset)
npm test --prefix frontend      # Vitest frontend suite
npm run lint --prefix frontend  # ESLint
npm run build --prefix frontend # Vite production build
npm run migrate --prefix backend
npm run test:visual --prefix frontend  # Playwright visual tests, local only
```

Run a single backend test file:

```bash
env -u NODE_ENV npm test --prefix backend -- --runInBand tests/path/to/file.test.js
```

Dev example database: host `localhost`, port `5433`, database `shop`, user `demo_reader`, password `demo`.

## API and Layering Conventions

- All API routes are under `/api`.
- Keep the layering Routes -> Controllers -> Repositories/Services.
- Keep all metadata SQL inside `repositories/`.
- Keep the query result contract `{ columns, rows, rowCount }`.
- Keep SQL dialect-aware for PostgreSQL, MySQL, SQLite, and ClickHouse.
- Parameterize values; validate and quote identifiers; preserve read-only source protections.
- Enforce authentication, current roles, resource grants, and ownership on every sensitive path; fail closed.
- Use existing `AppError` subclasses and Joi validation patterns.
- Update `docs/openapi.yaml` when API contracts change. Note: this file is referenced by skills but does not currently exist in the repo.

## Frontend Conventions

- Prefer existing patterns: feature modules/components, signals, `Events.emit/on`, `Modal`, `Toast`, `h()` DOM builder, and services wrapping `Http`.
- Keep SQL visible and editable; avoid hidden execution or destructive behavior.
- Preserve widget compatibility: widgets reference `query_id` and keep `chart_type` plus `chart_config` (`x_column`, `y_column`).
- Keep interactions keyboard-accessible and responsive.
- Add loading, error, empty, and cancellation states where relevant.

## Workflow Rules

- Read `AGENTS.md` for agent routing. For tickets: backend and/or frontend implementation based on the code, then QA acceptance checks, then review of the final diff. For user-visible work, use the UI/UX flow before implementation. Keep Playwright local.
- Keep changes scoped to the assigned task. Preserve unrelated changes.
- Do not commit or push unless explicitly asked.
- Do not add comments unless asked.
- Never expose or commit secrets.
- Prefer focused tests covering both success and denial/error paths.

## Intended Agent Workflow On This Repo

1. Confirm the requested outcome and scope.
2. Read this file, `AGENTS.md`, and the relevant code/tests.
3. Locate relevant skills under `.agents/skills/` (architect, backend, frontend, qa, review, ui-ux, accessibility, api-contract, handoff, delivery-evidence).
4. Implement or review the focused change using existing conventions.
5. Run targeted tests, then relevant suites, lint, and build.
6. Report changed files, exact commands and results, and remaining risks.

## Current Status (Notion + git, checked 2026-12-23)

Notion tracker snapshot:

- 87 cards: 73 Completed, 11 Backlog, 3 Blocked.
- Phase 3 self-service BI exit gate was met on 2026-12-22.
- Phase 1 production qualification remains open. I3 (first-run wizard), I4 (backup/restore verification), and I6 (installation qualification) are Blocked. This gates public rollout, embedding, and AI exposure.
- Open work includes project-centered upgrades LITA-316 through LITA-322 (P0/P1 Backlog), LITA-313 (Expert review), LITA-326 (In progress, assigned to opencode), LITA-401 DuckDB connector (Backlog, assigned to opencode), and Phase 4 items LITA-402 through LITA-408 (Backlog).
- AI features remain disabled-by-default/plan-only; local Ollama is the proposed first provider.
- Versioned pages and charts remain proposed Backlog work.

Local git state at time of writing:

- Branch: `feat/clickhouse-demo-dataset`, tracking `origin/feat/clickhouse-demo-dataset`.
- 2 commits ahead of `origin/main`: `dce5857` (optional ClickHouse demo dataset), `0e074f2` (ClickHouse sample dashboard loader).
- 5 commits behind `origin/main`, whose head is `81b1c08` (includes LITA-325, LITA-313, LITA-326, LITA-315, and ClickHouse sample data).
- Untracked: `.serena/`.

Recheck Notion and git before claiming or starting work. Do not treat this snapshot as an approval or lock.
