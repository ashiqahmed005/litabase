# Litabase Project Guardrails

## Purpose
Durable guardrails for table introspection, query generation, saved queries, and dashboard/widget UX.

## Backend Guardrails
- **Layering**: Routes -> controllers -> repositories/services. Keep dialect-specific DB execution in `backend/src/services/queryRunner.js`.
- **Query result contract**: Query execution returns `{ columns, rows, rowCount }` from `queryRunner`; query controllers add `executionMs`. Preserve this shape for existing consumers.
- **Remote query limits**: PostgreSQL and MySQL queries fail without partial results if the database sends more than 2 MiB per connection (including protocol metadata), returns more than 10,000 rows, or takes longer than 30 seconds. The API allows four concurrent remote queries per process. Narrow the SQL result or retry if the API is busy.
- **Connection/table metadata compatibility**: `GET /api/connections/:id/tables` and `POST /api/connections/:id/test` must remain backward-compatible. New metadata endpoints should be additive.
- **Dialect safety**: Support Postgres/MySQL/SQLite explicitly. Generated SQL and metadata queries must be dialect-aware.
- **Identifier/value safety**: Parameterize schema/table/value filters where supported. Where parameterization is impossible (identifiers, PRAGMA/table refs), validate identifiers with strict allow rules and quote per dialect. Never concatenate untrusted user input into SQL.
- **Errors**: Use `AppError` subclasses (`ValidationError`, `NotFoundError`) for expected client errors; global handler maps unexpected errors to 500.
- **Auth/roles**: Keep existing `authenticate` and `requireRole` checks on mutating/sensitive routes.

## Frontend Guardrails
- **Patterns**: Vanilla JS feature modules/components, signals, `Events.emit/on`, `Modal`, `Toast`, `h()` DOM builder, services wrapping `Http`.
- **Editor flow**: SQL is user-visible and editable. Template/builder actions should insert or preview SQL before/while running; avoid hidden destructive behavior.
- **Widget contract**: Widgets reference saved `query_id` and store `chart_type` + `chart_config` (`x_column`, `y_column`). Preserve compatibility when extending widget flows.
- **UX safety**: Default limits on generated preview/aggregation queries; handle large/slow query errors clearly.

## Testing Guardrails
- **Backend**: Jest tests under `backend/tests`. Add service/controller tests for new introspection/template/query behavior.
- **Frontend**: Vite build must pass; add Vitest tests where practical for pure logic (SQL/template builders).
- **Verification**: Run targeted tests for touched areas, then broader relevant tests when feasible.

## Current Relevant Files
- Backend: `backend/src/services/queryRunner.js`, `backend/src/controllers/connectionController.js`, `backend/src/routes/connections.js`, `backend/src/controllers/queryController.js`, `backend/src/routes/queries.js`
- Frontend: `frontend/js/features/connections.js`, `frontend/js/features/editor.js`, `frontend/js/features/queries.js`, `frontend/js/features/widgets.js`, `frontend/js/services/connection.service.js`, `frontend/js/services/query.service.js`

## Known Gaps / Follow-ups
- Rich column metadata can be extended with FK/index/row estimates.
- Table templates can become a shared registry/module with snapshot tests.
- Aggregation builder MVP needs filter/value safety strategy and chart/save handoff.
- Saved query actions can expand to fork/wrap/create-widget/export flows.
- MySQL/SQLite execution timeout parity is limited compared to Postgres `statement_timeout`.
