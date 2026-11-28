# Interactive Tickets

## Ticket A - Interactive Result Tables
**Status:** Implemented (MVP)
**Scope**
- Add client-side filter, sortable columns, pagination, row counts, and empty filtered state to shared table renderer.
- Apply to SQL editor results and dashboard table widgets through `Charts.renderTable`.

**Files**
- `frontend/js/charts/charts.js`
- `frontend/css/style.css`

**Acceptance criteria**
- Users can filter visible rows by text.
- Users can sort by clicking a column header; sort toggles asc/desc.
- Large result sets paginate client-side with Prev/Next and row counts.
- Table widgets and editor results both get the behavior.

## Ticket B - Chart Drill-down / Run-in-Editor
**Status:** Implemented (MVP)
**Scope**
- Add chart click handler support in chart rendering.
- Editor chart drill-down can copy filtered SQL or run filtered SQL in the editor.
- Widget chart drill-down can open a filtered query in the SQL editor.

**Files**
- `frontend/js/charts/charts.js`
- `frontend/js/features/editor.js`
- `frontend/js/features/widgets.js`
- `frontend/css/style.css`

**Acceptance criteria**
- Clicking a chart point/bar/slice opens drill-down details.
- Editor drill-down can run generated filtered SQL in place.
- Widget drill-down can navigate to SQL editor with generated filtered SQL.

## Ticket C - Widget Refresh Controls
**Status:** Implemented (MVP)
**Scope**
- Add per-widget Refresh action and dashboard Refresh action.
- Show widget last-updated metadata (rows, execution time, local time).

**Files**
- `frontend/js/components/WidgetGrid.js`
- `frontend/js/features/widgets.js`
- `frontend/js/features/dashboard.js`
- `frontend/partials/_pages.html`
- `frontend/css/style.css`

**Acceptance criteria**
- Each widget card has a Refresh action that reloads only that widget.
- Dashboard has Refresh action that reloads widgets.
- Widget metadata shows last load info after successful refresh.

## Ticket D - Dashboard Widget Filter
**Status:** Implemented (MVP)
**Scope**
- Add dashboard-level widget title/query filter input.
- Filter is client-side and resets when opening a dashboard.

**Files**
- `frontend/js/features/widgets.js`
- `frontend/js/features/dashboard.js`
- `frontend/partials/_pages.html`
- `frontend/css/style.css`

**Acceptance criteria**
- Users can filter visible widgets by title/query name.
- Clearing filter restores all widgets.
- Opening a dashboard resets the filter input.

## Ticket E - Professional Visual Refresh
**Status:** Implemented (MVP)
**Scope**
- Refresh design tokens, spacing, typography, surfaces, buttons, forms, tables, cards, widgets, modals, and chart styling for a more professional look.

**Files**
- `frontend/css/style.css`
- `frontend/js/charts/charts.js`
- `frontend/partials/_pages.html`

**Acceptance criteria**
- UI has consistent dark professional styling and improved hierarchy.
- Tables/charts/widgets share consistent surface and control styling.

## Ticket F - Visual Query Builder
**Status:** Implemented (MVP)
**Scope**
- New Query Builder page: connection/table pickers from existing metadata endpoints, column chips, DISTINCT, filter rows (=, <>, ranges, LIKE, IN, NULL, BETWEEN with AND/OR), aggregates (COUNT/SUM/AVG/MIN/MAX), group-by chips, order-by rows, default LIMIT.
- Live SQL preview with dialect-aware quoting (Postgres/MySQL/SQLite); Run in Editor (auto-runs) and Copy SQL.
- Single-table only (no joins) for this version; SQL stays editable in the editor.

**Files**
- `frontend/js/features/builder.js` (new)
- `frontend/js/features/editor.js` (`query:open-sql` run flag)
- `frontend/js/app.js`, `frontend/partials/_sidebar.html`, `frontend/partials/_pages.html`
- `frontend/css/style.css`

**Acceptance criteria**
- No backend changes; SQL generated client-side from metadata and always visible.
- Run in Editor navigates to the editor, loads the SQL, selects the connection, and executes.
- Incomplete filter rows are skipped in generation with a note; LIMIT defaults to 100.

## Ticket G - Security Hardening
**Status:** Implemented
**Scope**
- Add `express-rate-limit`: strict bucket on auth routes (login/register), looser per-user bucket on `/api/queries/run` and `/api/connections/:id/tables|columns`.
- Add `helmet` security headers (CSP, HSTS, X-Frame-Options); tune CSP for the built frontend.
- Replace CORS `origin: '*'` fallback with an explicit `FRONTEND_URL` allowlist; fail fast if unset in production.
- `crypto.js`: throw at boot when `ENCRYPTION_KEY` is missing/short in production instead of falling back to a hardcoded key.
- Add request validation schemas (`joi` or `zod`) for all write routes (auth, connections, queries, dashboards, widgets, schedules).

**Files**
- `backend/src/app.js`, `backend/package.json`, `backend/src/services/crypto.js`
- `backend/src/routes/*` and matching controller tests
- `backend/tests/**` (new rate-limit/validation tests)

**Acceptance criteria**
- Login attempts are rate-limited with 429 after threshold; query-run has a separate user-scoped limit.
- Security headers present on all responses; CORS rejects unknown origins.
- Boot fails with a clear error if `ENCRYPTION_KEY` is missing in production.
- Invalid payloads rejected with 400 before reaching controllers; backend test suite passes.

## Ticket H - Query Safety Guardrails
**Status:** To Do (priority: high)
**Scope**
- Enforce server-side row caps: stream/clamp results to a max-row limit in `queryRunner` for all dialects before building the response.
- Statement timeouts for MySQL and SQLite execution paths (Postgres already has `statement_timeout`).
- Read-only guard for non-editor execution paths (dashboard widgets, schedules, preview): reject destructive statements (DROP/DELETE/UPDATE/INSERT/TRUNCATE/ALTER) with 400.
- Preserve the existing result contract `{ columns, rows, rowCount, executionMs }`.

**Files**
- `backend/src/services/queryRunner.js`, `backend/src/controllers/queryController.js`
- `backend/tests/services/queryRunner.test.js`

**Acceptance criteria**
- A 1M-row source returns at most the configured row cap with `rowCount` accurate and truncated flag if introduced.
- Destructive SQL through dashboard/schedule paths is rejected; editor path unchanged for connection owners.
- MySQL/SQLite long-running queries are cancelled at the timeout.

## Ticket I - Scheduler Reliability
**Status:** To Do (priority: medium)
**Scope**
- Re-arm schedules from the DB on server boot (currently in-memory `node-cron` Map only, lost on restart).
- Add instance-level claims (Postgres advisory lock or DB lease column) so two app instances never double-send.
- Graceful shutdown: stop scheduler tasks and close DB pools on SIGTERM/SIGINT.

**Files**
- `backend/src/services/scheduler.js`, `backend/src/server.js`, `backend/src/db/index.js`

**Acceptance criteria**
- Restarting the server re-registers all active schedules without user action.
- Only one instance executes a due schedule when two share the DB.
- SIGTERM stops in-flight sends cleanly and closes connections (no dangling handles).

## Ticket J - Observability & Query Audit Trail
**Status:** To Do (priority: medium)
**Scope**
- Structured logging with `pino` (JSON logs, request-id per request) replacing `console.*`; HTTP request log middleware.
- `query_audit` table: user_id, connection_id, sql, execution_ms, row_count, status, created_at; written on every query run.
- Read-only admin endpoint to list recent audit entries; deep `/api/health` (DB reachable, scheduler armed, uptime).

**Files**
- `backend/src/db/schema.sql` (+ migration), `backend/src/repositories/auditRepository.js` (new)
- `backend/src/services/queryRunner.js` or `queryController.js` (write hook)
- `backend/src/app.js`, `backend/package.json`

**Acceptance criteria**
- Every query run persists an audit row with user, SQL, duration, row count, and success/error status.
- Logs are JSON with request ids correlating request log and audit writes.
- `/api/health` reports DB and scheduler status; admin can fetch audit history.

## Ticket K - Auth Token Lifecycle
**Status:** To Do (priority: medium)
**Scope**
- Add refresh tokens (DB-backed, rotating) + short-lived access tokens; revoke all sessions on logout and password change.
- Token expiry and secret validation enforced at boot.

**Files**
- `backend/src/db/schema.sql` (+ migration), `backend/src/controllers/authController.js`, `backend/src/middleware/auth.js`
- `frontend/js/services/auth.service.js` / `frontend/js/features/auth.js` (silent refresh on 401)

**Acceptance criteria**
- Access tokens expire quickly and are renewed by a valid refresh token; used refresh tokens are single-use.
- Logout revokes the refresh token; password change revokes all sessions.
- Frontend refreshes the session transparently without logging the user out.

## Ticket L - Result Export
**Status:** To Do (priority: medium)
**Scope**
- One-click export of current result set: CSV from the SQL editor and table widgets (reuse the emailer CSV builder), Excel (xlsx) via a lightweight lib.
- Client-side generation for visible/filtered rows; no new backend endpoints.

**Files**
- `frontend/js/charts/charts.js` or `frontend/js/core/exporter.js` (new)
- `frontend/js/features/editor.js`, `frontend/js/components/WidgetGrid.js`, `frontend/partials/_pages.html`, `frontend/css/style.css`

**Acceptance criteria**
- Editor and table widgets offer Export CSV/Excel; exported file matches the current filter/sort/pagination view.
- Export handles quoting/escaping for commas, quotes, and newlines in values.

## Ticket M - Parameterized Dashboard Filters
**Status:** To Do (priority: high)
**Scope**
- Dashboard-level parameter bar (date range, category) that safely re-runs affected widget queries.
- Parameters map to SQL placeholders per widget (query authors declare which parameters a query accepts); values pass through parameterized queries — never string-interpolated.

**Files**
- `backend/src/db/schema.sql` (+ migration: dashboard/widget parameter bindings), `backend/src/controllers/queryController.js`
- `frontend/js/features/widgets.js`, `frontend/js/features/dashboard.js`, `frontend/js/components/WidgetGrid.js`, `frontend/partials/_pages.html`, `frontend/css/style.css`

**Acceptance criteria**
- Changing a parameter re-runs only widgets bound to it, with loading state per widget.
- Parameter values are sent as bound parameters; no SQL injection through the parameter bar.
- Widgets without parameters are unaffected; parameter choices persist per dashboard view (not per user).

## Ticket N - Widget Result Caching & Auto-refresh
**Status:** To Do (priority: low)
**Scope**
- Short-TTL server-side cache for widget/query results (per query + parameters) so multi-widget dashboards don't stampede source DBs.
- Optional auto-refresh interval per widget (30s/1m/5m/off, client-side timer, pauses on hidden tab).

**Files**
- `backend/src/services/resultCache.js` (new), `backend/src/controllers/queryController.js`
- `frontend/js/features/widgets.js`, `frontend/js/components/WidgetGrid.js`

**Acceptance criteria**
- Repeated identical widget queries within TTL hit cache (`executionMs` reflects cache hit; `cached` flag exposed).
- Auto-refresh respects the chosen interval and stops when the tab is hidden.

## Ticket O - Roles & Sharing
**Status:** Backlog
**Scope**
- Role model (admin/editor/viewer) on users; viewers get read-only access to dashboards and cannot see raw SQL or run arbitrary queries.
- Read-only share links for dashboards (signed token URLs) with optional expiry.

**Files**
- `backend/src/db/schema.sql` (+ migration), `backend/src/middleware/auth.js`, route guards
- `frontend/js/features/*` (hide editor/builder/connections for viewers), share-link view

**Acceptance criteria**
- Viewers can open dashboards but not the SQL editor, query builder, or connection management.
- Share links render dashboards without authentication but cannot execute arbitrary SQL.
- Admin can manage users and roles.

## Ticket P - Builder: Step Preview & Save as Query
**Status:** To Do
*From competitive research (Metabase notebook editor): the cheapest high-value builder UX wins.*

**Scope**
- Preview button (play icon) next to the builder's SQL preview: runs the generated SQL with `LIMIT 10` (regardless of the configured limit) and renders the first rows inline in the builder pane.
- "Save as query" button: posts the generated SQL + name to the existing `POST /api/queries` endpoint; prompts for a name, no page navigation.
- Preview and Save both use the connection currently selected in the builder.

**Files**
- `frontend/js/features/builder.js`, `frontend/js/core/sqlBuilder.js` (build with explicit row-limit override)
- `frontend/js/services/query.service.js` (save call)

**Acceptance criteria**
- Preview never writes to the database and respects read-only guardrails (Ticket H) when landed.
- Save as Query appears in Saved Queries after reload; empty/incomplete builder state disables both buttons.

## Ticket Q - Builder: JOINs & HAVING
**Status:** To Do
*Promoted from Follow-ups; the biggest functional gap vs. Metabase/Superset builders.*

**Scope**
- Join block: pick a second table (same connection), join type INNER/LEFT, and left/right column pickers; chained joins stay out of scope for v1.
- `sqlBuilder.js` emits dialect-aware `JOIN ... ON a.x = b.y` with schema-qualified refs and prefix-ambiguity-safe column quoting.
- HAVING rows: operator filters on aggregate outputs (COUNT/SUM/AVG/MIN/MAX), emitted after GROUP BY only when aggregates exist.

**Files**
- `frontend/js/core/sqlBuilder.js` (+ cases in `frontend/tests/core/sqlBuilder.test.js`)
- `frontend/js/features/builder.js` (join row UI, HAVING row UI)

**Acceptance criteria**
- New tests cover: INNER/LEFT emission, HAVING placement after GROUP BY, HAVING rejected without aggregates, ambiguous-column quoting.
- Existing 13 sqlBuilder tests still pass; editor handoff unchanged.

## Ticket R - Threshold Alerts
**Status:** To Do
*From competitive research (Redash/Grafana/Metabase alerts): scheduler infra already exists.*

**Scope**
- Alert rule attached to a saved query: operator (=, >, <, >=, <=) + threshold + email recipients; evaluated by the scheduler after each scheduled run of that query.
- Email via `emailer.js` on trigger with the offending value and a link to the query; cooldown (e.g. one email per hour per alert) to avoid spam; optional "resolve" email when it returns under threshold.
- New `alerts` table + CRUD API (admin/editor only).

**Files**
- `backend/src/services/scheduler.js` (evaluate after run), `backend/src/services/emailer.js`
- `backend/src/db/schema.sql` (+ migration), new `backend/src/repositories/alertRepository.js`
- `backend/src/controllers/alertController.js` + `backend/src/routes/alerts.js`, frontend alert form in schedules page

**Acceptance criteria**
- Alert fires exactly once per cooldown window while the condition holds.
- Invalid queries / missing result columns mark the alert as errored, never crash the scheduler loop.

## Ticket S - Dashboard Email Subscriptions
**Status:** To Do
*From competitive research (Metabase dashboard subscriptions): extend scheduling from queries to dashboards.*

**Scope**
- Cron subscription attached to a dashboard: emails a digest with widget titles + headline numbers (first row / aggregate of each widget's saved query) and a link to the dashboard.
- Reuses schedule plumbing (node-cron + repository); add `type` column to schedules (`query_report` | `dashboard_digest`) with backward-compatible default.

**Files**
- `backend/src/services/scheduler.js`, `backend/src/services/emailer.js` (digest template)
- `backend/src/controllers/scheduleController.js`, `backend/src/db/schema.sql` (+ migration)

**Acceptance criteria**
- Existing query-report schedules behave identically after migration.
- Digest email renders without JS and lists every widget's value or an explicit error marker for failed widgets.

## Ticket T - Cross-widget Filtering (Drill-through)
**Status:** To Do
*Promoted from Follow-ups; Superset/Metabase-style interactivity for the widget grid.*

**Scope**
- Clicking a chart element (bar/slice/point) filters sibling widgets on the dashboard by that dimension/value pair (e.g. click "EMEA" slice → all widgets show EMEA only).
- Click again (or an ✕ chip) to clear; filter state is per-dashboard-session, not persisted.

**Files**
- `frontend/js/features/dashboard.js`, `frontend/js/components/WidgetGrid.js`, `frontend/js/charts/charts.js` (click callbacks)

**Acceptance criteria**
- Active filter is visible as a chip above the grid; clearing restores original widget data.
- Works for table widgets (click a cell value) and at least bar/pie charts.

## Ticket U - Natural-Language to SQL (AI)
**Status:** Backlog (bigger lift — needs an LLM API key)
*From competitive research (Metabot/WrenAI): the 2026 differentiator; keep human review in the loop.*

**Scope**
- Prompt box in the SQL editor: `POST /api/ai/sql` sends the question + connection's table/column metadata to an LLM (`OPENAI_API_KEY`-style env var) and returns a candidate SELECT.
- Result loads into the editor unexecuted for review, then runs through the normal guarded path.
- Key read from env; endpoint disabled (503) when unset; strict rate limit; prompt never includes stored connection passwords.

**Files**
- New `backend/src/controllers/aiController.js` + `backend/src/routes/ai.js`, `backend/src/config/env.js` (optional key)
- `frontend/js/features/editor.js` (prompt box), `frontend/js/services/query.service.js`

**Acceptance criteria**
- Endpoint refuses non-SELECT output (reuse Ticket H read-only guard) and caps prompt size.
- No API key configured → UI hides the box; API returns 503.

## Follow-ups
- Table virtualization for very large result sets.
- Save drill-down as a new saved query/widget.
