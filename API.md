# Litabase API reference

Litabase serves its JSON API below `/api`. For local development the default
origin is `http://localhost:3000`. The production Compose Nginx listener uses
plain HTTP on port 80 and should be reachable only from trusted local paths or
the separately configured HTTPS reverse proxy. Public clients must use that
HTTPS origin so passwords, invitation codes, and bearer tokens are encrypted
in transit.

## Authentication and access

`POST /api/auth/register` and `POST /api/auth/login` are public. Registration
requires the bootstrap code for the first administrator or a valid invitation
code for another account. Successful registration and login return a JWT in
the `token` field. Send it on every other endpoint:

```http
Authorization: Bearer <token>
```

Roles are `admin`, `editor`, and `viewer`. A role alone does not grant access
to every connection or dashboard: administrators grant resource access, and
the API checks those grants on requests. Editors generally manage their own
queries, models, dashboards, schedules, and alerts. Administrators can manage
accounts and shared resources. Viewers can read granted dashboards and run
queries published to their dashboard widgets.

Connections support `postgres`, `mysql`, `sqlite`, and `clickhouse`.

Example login:

```sh
API=http://localhost:3000/api
curl --fail-with-body "$API/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"analyst@example.com","password":"replace-with-password"}'
```

Copy the returned `token` into the `TOKEN` shell variable before running the
authenticated examples below.

## Endpoints

`Any` means any authenticated user. All listed role requirements also require
the relevant resource grant where applicable.

### Setup and accounts

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/setup` | Admin | Read setup status; optional `project_id` selects that project's independent setup progress |
| POST | `/api/setup/source` | Admin | Connect the sample or an authorized source during setup; optional `project_id` links the source and grants the admin access in that project |
| POST | `/api/setup/finish` | Admin | Save the starter dashboard selection in the scope stored by setup |
| POST | `/api/sample` | Admin | Open or reopen the isolated synthetic sample project and its curated dashboard |
| POST | `/api/sample/reset` | Admin | Reset the sample project, connection settings, and curated dashboard |
| DELETE | `/api/sample` | Admin | Remove the sample project and its unreferenced synthetic connection |
| POST | `/api/auth/register` | Public | Register the first admin or consume an invitation |
| POST | `/api/auth/login` | Public | Log in and receive a JWT |
| GET | `/api/auth/me` | Any | Read the current user |
| POST | `/api/auth/invitations` | Admin | Issue a one-use invitation |
| PUT | `/api/auth/grants` | Admin | Grant or revoke connection, dashboard, or delivery access |
| GET | `/api/admin` | Admin | Read account and access overview |
| GET | `/api/admin/diagnostics` | Admin | Read redacted runtime and migration diagnostics |
| PUT | `/api/admin/users/:id` | Admin | Change a role, suspend, or resume an account |
| DELETE | `/api/admin/users/:id` | Admin | Remove an account |
| POST | `/api/admin/invitations/revoke` | Admin | Revoke an invitation by email |
| GET | `/api/dashboards/:id/embed-grants` | Admin | Inspect dashboard embed grants; token values are never returned |
| POST | `/api/dashboards/:id/embed-grants` | Admin | Create a revocable, expiring read-only dashboard capability |
| DELETE | `/api/dashboards/:id/embed-grants/:grantId` | Admin | Disable a dashboard embed capability immediately |

### Projects

Projects organize new saved work inside one installation. Existing resources
remain in the legacy scope (`project_id` unset) under their current access
checks. Project names are not unique; use IDs for access and lookups. Project
routes require an authenticated account; mutation endpoints require an
administrator.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/projects` | Any | List all projects for an administrator or joined projects for a member |
| POST | `/api/projects` | Admin | Create a project |
| GET | `/api/projects/:id` | Admin/Joined member | Read a project |
| PUT | `/api/projects/:id` | Admin | Rename a project |
| DELETE | `/api/projects/:id` | Admin | Delete an empty project |
| GET | `/api/projects/:id/members` | Admin | List project members |
| PUT | `/api/projects/:id/members/:userId` | Admin | Set a member as `author` (installation editor) or `reader` |
| DELETE | `/api/projects/:id/members/:userId` | Admin | Remove a member and their project source grants |
| GET | `/api/projects/:id/publications` | Admin | List project dashboards and project/direct publication state |
| PUT | `/api/projects/:id/publications/:dashboardId` | Admin | Publish the reviewed dashboard snapshot to project members |
| DELETE | `/api/projects/:id/publications/:dashboardId` | Admin | Withdraw only the project publication path |
| GET | `/api/projects/:id/sources` | Admin | List linked sources and explicit source grants |
| PUT | `/api/projects/:id/sources/:connectionId` | Admin | Link a connection to the project |
| DELETE | `/api/projects/:id/sources/:connectionId` | Admin | Unlink a connection from the project |
| PUT | `/api/projects/:id/sources/:connectionId/grants/:userId` | Admin | Grant a project author or administrator source access in this project |
| DELETE | `/api/projects/:id/sources/:connectionId/grants/:userId` | Admin | Revoke the project source grant |

`POST /api/queries`, `POST /api/models`, and `POST /api/dashboards` accept an
optional `project_id` to create project-owned work. Their update endpoints do
not move resources between projects. A project query or model requires an
explicit project source grant in addition to the project source link; legacy
installation connection grants never imply project access and project grants
never create legacy connection grants. Project dashboards and saved
definitions are not exposed through embed grants, schedules, or alerts.
Project dashboards may be explicitly published to project members or directly
shared with a viewer; these are independent access paths.

`GET /api/dashboards`, `GET /api/queries`, and `GET /api/models` accept
`?project_id=<uuid>` to list one project's resources or `?scope=legacy` to
list the legacy `project_id IS NULL` scope. Supplying both is a `400` error.
Without either parameter the list keeps the existing unfiltered behavior.

Every project response includes `is_sample`, which is `true` only for the
single built-in sample project. Sample operations always select that project
by its flag and ID, never by its name, so a user project named
`Sample sales project` is unaffected.

### Sample project

`POST /api/sample` opens a populated, isolated project for an administrator
and returns `{project, dashboard_id, connection_id}`. The project uses an
in-memory SQLite source with a fixed synthetic fixture and requires no external
database, AI provider, SMTP server, script, or other service. The response
project has `is_sample: true`. Repeating the request reuses the existing
sample project, connection, and dashboard without duplicating widgets or
overwriting edits. If the tracked sample dashboard was deleted, the endpoint
removes orphaned sample queries and reseeds the curated dashboard.

The synthetic `orders` table contains 18 orders from January 1 through March
31, 2026 (UTC) with `id`, `order_date`, `region`, `category`, `status`, and
`amount`: 13 completed orders totaling $11,000, 3 pending totaling $1,400, and
2 refunded totaling $900 (all statuses total $13,300). The curated `Sample
sales dashboard` contains explanatory text card, Completed revenue metric,
Completed sales count metric, Monthly completed revenue line chart, Completed
revenue by category bar chart, Completed revenue by region pie chart, Order
status table, and Sales detail table.

Completed revenue/count and the monthly, category, and regional charts count
only `completed` orders. Order status and Sales detail include every status.
Dashboard filter `region=North` narrows Completed revenue by region to North
($4,200 from 4 completed sales) and Sales detail to 5 North orders including
one pending order; cards without a `region` result column return
`filterStatus.status: "skipped"` so the UI can state that the filter was not
applied. The sample banner links to the normal connection setup for the
user's own database.

`POST /api/sample/reset` resets the sample connection fields and visibility
state, deletes the sample project's dashboards, queries, data models, and
setup progress, and reseeds the curated dashboard. It returns `404` when no
sample project exists. `DELETE /api/sample` removes the sample project and its
content, then deletes its synthetic connections only when no revisions,
queries, models, or project sources still reference them; it returns
`{removed: true}` or `{removed: false}` when there is no sample project.
Neither operation matches resources by name. Removing the sample leaves the
entry available to open a fresh sample project again later.

### Connections and query execution

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/connections` | Admin/Editor | List connections available to the user; `?project_id=` lists explicit project sources |
| POST | `/api/connections` | Admin | Create a connection |
| POST | `/api/connections/:id/test` | Admin/Editor | Test an authorized connection (optional `?project_id=` context) |
| GET | `/api/connections/:id/tables` | Admin/Editor | List source tables, or a bounded searchable page (`search`, `limit`, `offset`; optional `?project_id=` context) |
| GET | `/api/connections/:id/columns?table=...&schema=...` | Admin/Editor | List columns for a table (optional `project_id` query parameter) |
| GET | `/api/connections/:id/schema` | Admin/Editor | Read source schema metadata (respects the connection hide-list; optional `?project_id=` context) |
| POST | `/api/connections/:id/preview` | Admin/Editor | Preview at most 100 rows of a visible table; audited as `table.preview` (optional `project_id` body field) |
| POST | `/api/connections/:id/table-draft` | Admin/Editor | Profile a bounded sample of one visible table and return deterministic editable card suggestions for a dashboard draft; audited as `table.draft.inspect` (optional `project_id` body field) |
| POST | `/api/connections/:id/table-draft/preview` | Admin/Editor | Validate and preview one draft card with bounded rows and optional exact filtered row count; audited as `table.draft.preview` (optional `project_id` body field) |
| GET | `/api/connections/:id/visibility` | Admin | Read the hidden table and column hide-list and its version |
| PUT | `/api/connections/:id/visibility` | Admin | Replace the hidden table and column hide-list using its current version (stale writes return `409`) |
| PUT | `/api/connections/:id` | Admin | Update a connection |
| DELETE | `/api/connections/:id` | Admin | Delete a connection with no dependent saved queries or models |
| POST | `/api/queries/run` | Admin/Editor | Run ad-hoc SQL on an authorized connection (optional `project_id` body field) |
| GET | `/api/queries/history` | Any | Read the current user's latest 50 run outcomes (metadata only) |
| GET | `/api/queries` | Admin/Editor | List saved queries |
| GET | `/api/queries/:id` | Admin/Editor | Read an authorized saved query |
| POST | `/api/queries` | Admin/Editor | Save a query |
| PUT | `/api/queries/:id` | Admin/Editor | Update a query you own (admins can manage queries on granted connections) |
| DELETE | `/api/queries/:id` | Admin/Editor | Delete an owned query (admins can manage queries on granted connections and force-delete dependent chart history) |
| POST | `/api/queries/:id/run` | Any | Run an authorized saved query; viewers need a published dashboard widget |

`GET /api/connections/:id/visibility` returns `hidden_tables`, `hidden_columns`,
and `version`. Send that `version` with the replacement lists to
`PUT /api/connections/:id/visibility`. A stale version returns `409` without
changing the persisted list; reload and retry.

`GET /api/connections/:id/tables` without `search`, `limit`, or `offset`
returns the existing `{ tables }` payload. Supplying any of those query
parameters returns a paged catalog response:
`{ tables, search, limit, offset, nextOffset, hasMore }`. `search` matches the
schema-qualified table name case-insensitively (up to 200 characters), `limit`
is 1–100 (default 25), and `offset` is a non-negative position in the full
ordered catalog, not a count of visible rows. Hidden tables are excluded before
pages are filled. Clients must request the next page with the returned
`nextOffset`; computing `offset = page × limit` can skip or repeat tables when
hidden entries are present. `nextOffset` is `null` only when the listing is
complete.

Each request scans at most 5,000 raw catalog entries to fill a page. If that
budget is reached, the response can contain fewer than `limit` tables, or none,
with `hasMore: true` and `nextOffset` set to the next catalog position. A
following request continues the scan from that cursor.

Connection discovery, testing, metadata, preview, table draft inspection, table
draft preview, and ad-hoc SQL accept an optional project context: `project_id`
as a query parameter for `GET /api/connections`, `POST
/api/connections/:id/test`, and the metadata routes, or as a JSON body field
for `POST /api/connections/:id/preview`, `POST
/api/connections/:id/table-draft`, `POST
/api/connections/:id/table-draft/preview`, and `POST /api/queries/run`. With
`project_id`, the caller must hold an explicit project source grant for that
connection and project; installation connection grants do not apply. Without
it, the legacy connection grant is required.

#### Table dashboard drafts (LITA-320)

`POST /api/connections/:id/table-draft` with `{ schema?, table, project_id? }`
profiles a bounded sample of at most 1,000 rows (reading one extra row to
detect sampling) from only visible columns and returns the column roles,
bounded value samples, profiled row count, `sampled` and `sample_limit`, date
range, warnings, and deterministic card suggestions. Date columns are detected
by source type or date-shaped values; identifiers (`id`, `*_id`, `*_key`,
primary keys, or UUID columns) and other non-numeric columns are never summed
or aggregated. Suggestions cover a summary/KPI card, monthly trend when a date
column exists, a breakdown when a category column exists, and a bounded detail
table, using row count when no safe numeric measure exists. Sparse,
identifier-only, empty, and sampled tables return the limited suggestions they
can support plus plain-language warnings. When a table is sampled, profiled date
columns also read their latest full-table value with a 10-second `MAX(...)`
timeout so `last_days` windows anchor to the newest date rather than the sample;
if that lookup times out, the response warns and `last_days` windows are
unavailable for those columns. This endpoint uses the query run rate limit.

A draft card contains `kind` (`metric`, `trend`, `breakdown`, or `detail`),
`title`, `chart_type`, `measure: { column, aggregation }`, optional `unit` and
`number_format`, optional `date_column` and `date_range: { kind: "all" |
"last_days", days }`, optional `status_column`/`status_value`, optional
`category_column` for breakdowns, and `columns` for detail tables. Amount units
are never inferred; the UI requires an explicit review of date, unit/currency,
aggregation, time window, and the meaning of any status filter such as
`completed`. Supported aggregations are `count`, `sum`, `avg`, `min`, and
`max`; only visible numeric non-identifier columns can be aggregated. Draft
cards support single-series `area` trend and `bar_horizontal` breakdown charts
in addition to `line`, `bar`, `pie`, `metric`, and `table`; multi-series,
stacked, percent-stacked, combo, and scatter types are not created from table
drafts.

`POST /api/connections/:id/table-draft/preview` accepts the same table context
plus `card` and optional `include_counts` (default `false`). It rechecks the
hide-list, validates every referenced column, and returns the card SQL,
plain-language explanation, chart config, preview rows (bounded to 300 and
card-specific limits), `source_rows` from the bounded profile sample,
`sampled`, and `matching_rows`. By default `matching_rows` is `null` and no
full-table `COUNT(*)` runs; send `include_counts: true` to opt in to an exact
filtered count for small tables. Card totals still come from the generated
aggregate SQL over the filtered input. Filter values are safely escaped or
rejected; NUL and backslash values are rejected so generated SQL is
self-contained across PostgreSQL, MySQL, SQLite, and ClickHouse.

`POST /api/dashboards/draft` creates the project-scoped private dashboard from
reviewed cards in one transaction. The body requires `create_key` (UUIDv4),
`project_id`, `connection_id`, `schema`, `table`, `name`, `reviewed: true`, and
1–8 `cards`. Project membership/source access and the hide-list are rechecked
inside the transaction before any insert. The save key is bound to a
fingerprint of the resolved project, connection, schema, table, name, and card
content. Repeating the same `(created_by, create_key)` with the same content
returns the existing dashboard with `reused: true` and HTTP `200` without
creating duplicate queries or widgets; a first save returns `201`. Reusing the
same key with different content in the same project returns HTTP `409` without
returning or overwriting the existing draft. Failures roll back the dashboard,
queries, and widgets together. Saved queries embed escaped literals rather than
runtime bound parameters, and sharing, publication, or scheduling remain
separate explicit actions.

Example ad-hoc PostgreSQL query with a bound parameter:

```sh
curl --fail-with-body "$API/queries/run" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"connection_id":"<connection-uuid>","sql":"SELECT region, total FROM orders WHERE region = $1","parameters":["North"]}'
```

Query results contain `columns`, `rows`, and `rowCount`; `executionMs` is
included for completed query runs. A result may include `truncated: true` when
the configured row or response-size limit is reached. Only `POST /api/queries/:id/run`
responses include `X-Query-Cache` (`HIT` or `MISS`).

Example saved-query request body:

```json
{
  "name": "Orders by region",
  "sql_text": "SELECT region, total FROM orders WHERE region = $1",
  "connection_id": "<connection-uuid>"
}
```

Send it to `POST /api/queries`. `description` is optional. The SQL text is
stored as provided and runs against the selected authorized connection.

Dashboard filters are submitted to a saved query run with its widget ID. The
filter body is mutually exclusive with `parameters`:

```json
{
  "widget_id": "<widget-uuid>",
  "filters": [
    {"column": "region", "op": "eq", "values": "North"}
  ]
}
```

Filter operators are `eq`, `ne`, `gt`, `ge`, `lt`, `le`, `like`, `nlike`,
`in`, and `notin`. At most eight filters are accepted. `values` may be a
single value or an array of up to 20 values; arrays are useful with `in` and
`notin`. The `gt`, `ge`, `lt`, `le`, `like`, and `nlike` operators require
exactly one non-null value. Filters that do not match a query result column
are skipped so unrelated widgets can still run. When filters are submitted, the
response includes `filterStatus` with `status` (`applied`, `partial`, or
`skipped`), the applied filter column names, and each skipped column with a
reason (`column_not_in_result`). Clients should surface skipped filters
alongside affected cards because the card result is not narrowed by them.

```json
{
  "columns": ["amount"],
  "rows": [[12]],
  "rowCount": 1,
  "executionMs": 4,
  "filterStatus": {
    "status": "skipped",
    "applied": [],
    "skipped": [{"column": "region", "reason": "column_not_in_result"}]
  }
}
```

### Models, dashboards, and delivery

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/models` | Admin/Editor | List models on granted connections |
| GET | `/api/models/:id` | Admin/Editor | Read a model on a granted connection |
| POST | `/api/models` | Admin/Editor | Create a model on a granted connection |
| PUT | `/api/models/:id` | Admin/Editor | Update a model you own (admins can manage any model on granted connections) |
| DELETE | `/api/models/:id` | Admin/Editor | Delete a model you own (admins can manage any model on granted connections) |
| GET | `/api/dashboards` | Any | List dashboards available to the user |
| GET | `/api/dashboards/:id` | Any | Read an authorized dashboard and its widgets |
| POST | `/api/dashboards` | Admin/Editor | Create a dashboard |
| POST | `/api/dashboards/draft` | Admin/Editor | Atomically save a reviewed table dashboard draft in a project; idempotent by `create_key` and request fingerprint, rejects changed retries, and rechecks source access/hide-list in the transaction |
| PUT | `/api/dashboards/:id` | Admin/Editor | Update a dashboard you own if it has no dashboard/delivery grants or schedules (admins can manage any) |
| DELETE | `/api/dashboards/:id` | Admin/Editor | Delete a dashboard you own if it has no dashboard/delivery grants or schedules (admins can manage any) |
| POST | `/api/dashboards/:id/widgets` | Admin/Editor | Add a widget to an editable dashboard (admins can manage any) |
| GET | `/api/dashboards/:id/charts` | Admin/Editor | List the latest accessible chart version per chart in the dashboard project for reuse; omits SQL, credentials, and connection metadata |
| PUT | `/api/dashboards/:id/widgets/order` | Admin/Editor | Atomically replace widget positions for the full ordered widget list |
| PUT | `/api/dashboards/:id/widgets/:widgetId` | Admin/Editor | Update a widget on an editable dashboard (admins can manage any) |
| DELETE | `/api/dashboards/:id/widgets/:widgetId` | Admin/Editor | Remove a widget from an editable dashboard (admins can manage any) |
| GET | `/api/dashboards/:id/revisions` | Admin/Editor | List page revision metadata for an editable dashboard you can author |
| POST | `/api/dashboards/:id/revisions` | Admin/Editor | Explicitly save the current draft as an immutable page revision using `expected_draft_version` and optional `note` |
| GET | `/api/dashboards/:id/revisions/:revisionId` | Admin/Editor | Preview a saved page revision with exact chart-version refs or text-card content |
| POST | `/api/dashboards/:id/revisions/:revisionId/restore` | Admin/Editor | Copy a saved page revision into the current draft using `expected_draft_version`; retains history and does not publish |
| GET | `/api/dashboards/:id/widgets/:widgetId/revisions` | Admin | List revisions available to publish |
| PUT | `/api/dashboards/:id/widgets/:widgetId/revisions` | Admin | Publish a query revision using `revision` and `expected` UUIDs |
| GET | `/api/schedules` | Admin/Editor | List schedules for authorized dashboards |
| POST | `/api/schedules` | Admin/Editor | Create a schedule for an authorized dashboard |
| PUT | `/api/schedules/:id` | Admin/Editor | Update an owned or administrated schedule |
| DELETE | `/api/schedules/:id` | Admin/Editor | Delete an authorized schedule |
| POST | `/api/schedules/:id/run` | Admin/Editor | Trigger an authorized schedule manually |
| GET | `/api/alerts` | Admin/Editor | List alerts (editors see their own) |
| POST | `/api/alerts` | Admin/Editor | Create an alert on a saved query you own (admins can use any query on a granted connection) |
| PUT | `/api/alerts/:id` | Admin/Editor | Update an alert you own (admins can manage all) |
| DELETE | `/api/alerts/:id` | Admin/Editor | Delete an alert you own (admins can manage all) |

`GET /api/dashboards` returns each dashboard with `widget_count`,
`created_by_name`, `published`, `publication_stale`, `shared`, and
`source_names`. `source_names` includes only source connections the caller can
read for that dashboard's widget revisions; callers without source access
receive an empty array and the UI labels the source as restricted. Publication
flags reflect project publication state and whether a stored publication
snapshot differs from the current dashboard.

Widget definitions accept `table`, `bar`, `line`, `pie`, `scatter`, `metric`,
`text`, `area`, `area_stacked`, `area_percent_stacked`, `bar_grouped`,
`bar_stacked`, `bar_horizontal`, `combo`, `histogram`, `waterfall`, `bubble`,
`radar`, `heatmap`, `cohort_heatmap`, `funnel`, `treemap`, `sankey`, `boxplot`,
and `gauge` card types. Chart, table and
`metric` cards require a `query_id`. Chart cards keep the legacy
`x_column`/`y_column` config and also accept optional `y_columns` (ordered,
unique value columns for multi-series charts), `x_label`, `y_label`,
`number_format` (`number`, `compact`, `currency`, `currency_compact`,
`percent`, or `date`), `currency_code` (ISO 4217, e.g. `USD`),
`show_legend`, `legend_position` (`top`, `bottom`, `left`, or `right`),
`show_grid`, and `combo_line_columns` (combo line series). Matrix and flow
charts add `row_column`, `value_column`, `source_column`, and `target_column`;
bubble charts add `size_column`. Optional analysis settings include
`histogram_bins` (1–100), `reference_value`/`reference_label`,
`min_value`/`max_value` for gauges, and null values for clearing optional
numbers; unknown legacy keys are preserved. `metric` cards require
`chart_config.y_column` plus optional `unit` (up to 16 characters) and
`number_format` (same values as chart cards). `text` cards require trimmed
`chart_config.content` (1–10,000 characters) and must not supply a `query_id`;
saving a text card clears `query_id` and `revision_id`. Published text cards
appear in dashboard reads and embeds without a query run endpoint.

Reorder widgets with `PUT /api/dashboards/:id/widgets/order` and a body such as
`{"widgets":[{"id":"<uuid>","position":{"order":0,"size":"md"}}]}`. The list
must contain every widget currently on the dashboard exactly once; a stale or
partial list returns `409` before any position is changed. All positions are
updated in one transaction.

Dashboard drafts expose numeric `draft_version` and persisted `filters` to
authoring roles; viewer and embed payloads omit both plus unpublished
`chart_id`/`chart_revision_id` pointers. Content, layout, filter, or widget
changes advance `draft_version`. Add a widget from an exact reusable chart
version with `{"chart_revision_id":"<uuid>","position":{...}}` instead of
mutable `query_id`/`title`/`chart_type`/`chart_config`; the chart must belong
to the dashboard project and its source must remain accessible. `GET /api/dashboards/:id/charts` lists one latest accessible chart revision per chart identity in that project so editors can place an existing chart version without rebuilding it; it excludes text cards and returns no SQL, credentials, or connection metadata.

Page revisions are append-only. `POST /api/dashboards/:id/revisions` requires
the current `draft_version` and writes one page snapshot plus one placement per
widget. Data placements pin an immutable chart revision and its exact
`query_revision_id`; unchanged chart definitions reuse the existing chart
revision instead of creating a duplicate. `GET` list and preview return
metadata and definitions without SQL, credentials, or result rows. Both
history endpoints and restore require current authoring access and current
access to the current and referenced historical sources. Restore updates the
current dashboard draft, preserves revision history, increments
`draft_version`, and never publishes; version changes made by other editors
return `409`. If the current draft differs from the latest saved revision,
restore first appends an automatic "Before restoring revision N" revision in
the same transaction and returns its `before_restore_revision_id` and
`before_restore_revision`. Saving or restoring an actively shared or scheduled
dashboard is blocked by the existing edit rules. Chart history retains its
query revisions: a non-admin delete of a query referenced by dashboard widgets
or saved chart history returns `409`. An administrator delete force-deletes
the query in one transaction, cascading its widgets and discarding dependent
saved chart history, placements, and orphan chart identities. Removing a
dashboard cascades its page history and removes chart identities no longer
referenced by another draft or page revision. Audit events record the actor,
action, and version identifiers without SQL or result data.

### Signed dashboard embeds

Embedding is disabled unless `EMBED_ALLOWED_ORIGINS` contains one or more exact
HTTPS parent origins. Administrators can create grants for one dashboard with
`POST /api/dashboards/:id/embed-grants` and a JSON body such as
`{"parent_origin":"https://portal.example.com","expires_in_seconds":3600}`.
The lifetime must be between 300 seconds and 24 hours. The response includes a
signed capability token once. Keep it private. Later `GET` requests list grant
metadata only; they never return the token. `DELETE` revokes a grant
immediately.

Open the embed with `/embed/<grant-uuid>/<dashboard-uuid>#<token>`. The browser removes the
fragment from the address bar before requesting data, then sends the token only
in the `Authorization: Embed <token>` header. It is not placed in query
parameters or local storage.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/embed/grants/:grantId/dashboards/:dashboardId` | Embed capability | Read dashboard title, description, and safe widget display settings |
| POST | `/api/embed/grants/:grantId/dashboards/:dashboardId/widgets/:widgetId/run` | Embed capability | Run that dashboard widget's pinned revision and return result columns/rows |

The capability is scoped to one dashboard and its pinned widget revisions, and
the embed shell's per-grant CSP allows only that grant's configured parent
origin. Editors cannot change an actively embedded dashboard until its grants
expire or are revoked; administrators retain management access. The embed API
has no dashboard enumeration, saved-query, connection,
ad-hoc SQL, or mutation endpoints. Normal application pages reject framing. A
custom reverse proxy must apply the same per-grant `frame-ancestors` policy
and deny framing for normal routes.

Host applications can use the zero-dependency browser SDK at
`/sdk/litabase-embed.js` (`mountDashboard`, `parseSignedEmbedLink`, and the
`<litabase-dashboard>` custom element) to validate signed links and mount the
read-only dashboard frame. The bundled Nginx serves this public asset with
`Access-Control-Allow-Origin: *` so host pages can import it cross-origin; host
applications should also pin accepted origins with `allowedOrigins` /
`allowed-origins`. The SDK emits `litabase-load` only after an origin- and
source-checked ready message from the embed shell. See the
[Embedding SDK](README.md#embedding-sdk) section and the
[sample host application](examples/embed-sample).

### Connected agents (MCP)

Connected agents let an administrator or editor authorize a read-only MCP client
inside one project. Management routes require an authenticated JWT account with
the `admin` or `editor` role. A grant is owned by the signed-in account, pinned
to a project the account can access, and disabled until explicitly connected.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/agents/catalog` | Admin/Editor | Read the MCP endpoint and the available tool names, descriptions, permissions, data sent, and input schemas |
| GET | `/api/agents` | Admin/Editor | List your agent grants with project pin and status; token values and hashes are never returned |
| POST | `/api/agents` | Admin/Editor | Create a disabled grant pinned to an accessible project with `{name, project_id, tools}` |
| POST | `/api/agents/:id/enable` | Admin/Editor (owner) | Connect or renew a grant with `{reviewed: true, ttl_seconds}`; returns the token once |
| DELETE | `/api/agents/:id` | Admin/Editor (owner) | Disconnect a grant immediately and invalidate its token |

`tools` must be a non-empty list of catalog tool names. `ttl_seconds` must be
one of `3600` (default), `86400`, `604800`, or `2592000`. Enabling requires
`reviewed: true` and a currently accessible project. A disconnected grant
returns `409` and cannot be reconnected; create a new grant instead. The
returned token starts with `lba_`, is displayed once, and is stored only as a
SHA-256 hash. Only a short token prefix and expiry metadata are listed. `DELETE`
clears the stored hash, prefix, and expiry immediately, and any later request
with the old token returns `401`.

Send MCP JSON-RPC 2.0 requests to `POST /api/mcp` with the agent token in
`Authorization: Bearer lba_...`. The route is stateless HTTP JSON-RPC and checks
the grant, the owning account's active role, suspension state, current project
access, and current project source access on every request. MCP authentication
failures return `401`; lost project access returns `403`. Supported methods are
`initialize` (protocol version `2025-03-26`), `ping`, `notifications/*`
(accepted with `202`), `tools/list`, and `tools/call`. Tool authorization or
argument failures are returned as a JSON-RPC result with `isError: true`;
malformed JSON-RPC requests, invalid parameters, and unknown methods use
JSON-RPC errors `-32600`, `-32602`, and `-32601`.

Available tools are `get_project_context`, `list_accessible_sources`,
`list_source_tables`, and `suggest_table_cards`. The first reads project and
grant context without source data. Source tools require current explicit source
access and omit hidden tables and columns; `list_source_tables` accepts
`connection_id`, `search`, `limit`, and `offset`. `suggest_table_cards` accepts
`connection_id`, optional `schema`, and `table`, and returns metadata, warnings,
and card suggestions plus a draft-editor route that requires user review before
saving. Agents are read-only: `tools/list` advertises only tools allowed by both
the grant and current source access, and no tool executes SQL, returns raw rows,
sampled cell values, credentials, or connection secrets, or saves, publishes, or
shares a dashboard. Grant creation, connection, disconnection, and tool calls
write audit events with actor, action, target, tool label, outcome, and duration,
without SQL, source details, result data, or tokens. MCP requests are limited to
120 per grant per minute by default (`AGENT_RATE_LIMIT_MAX`).

### Health

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Compatibility health check |
| GET | `/api/health/live` | Public | Process liveness |
| GET | `/api/health/ready` | Public | Metadata database readiness; does not test analytics sources |

## Request and error behavior

Write endpoints accept JSON. Invalid request bodies return `400`; unknown
properties are stripped during validation. Authentication failures return
`401`, missing role or resource access returns `403`, missing resources return
`404`, and conflicting changes return `409`. Rate-limited endpoints return
`429`. Application errors use a JSON object with an `error` message. Internal
errors return a generic `500` message; database details and credentials are
not returned to clients.

Login and registration are limited to 20 requests per 15 minutes by default;
query runs and table draft inspection/preview to 300 per user per minute;
connection metadata operations to 120 per user per minute; alert mutations to
20 per user per 15 minutes; MCP agent requests to 120 per grant per minute. The
corresponding settings are `AUTH_RATE_LIMIT_MAX`, `QUERY_RATE_LIMIT_MAX`,
`METADATA_RATE_LIMIT_MAX`, `ALERT_MUTATION_RATE_LIMIT_MAX`, and
`AGENT_RATE_LIMIT_MAX`. See the
[environment variable reference](README.md#environment-variable-reference) to
configure these limits.

## Project access contract (LITA-316)

LITA-316 implements persistent project ownership, membership, linked sources,
and explicit project source authorization. Existing installations keep their
IDs, URLs, creators, grants, query revisions, widget pins, schedules, alerts,
and embed links in the legacy scope (`project_id IS NULL`).

Project readers can discover project metadata but cannot open project drafts
or use project sources. Project authors can create and edit their own drafts
when they also hold explicit source access. Administrators manage projects,
members, and sources, but still require explicit source access to use a
project connection. Project publication is supported by the routes above.
Embedding and delivery remain separate capabilities and do not follow from
project membership or dashboard grants. Report delivery grants apply only to
legacy dashboards; project dashboards cannot use report delivery. The table
and examples below describe the full project permission contract.

### Permissions

An administrator would create projects and manage membership. A project
author must be an installation editor. A reader can be an editor or viewer.
A direct dashboard grant remains available to a viewer. The rows below
describe rights within one project. They confer no access to another project.

| Action | Installation admin | Project author | Project reader | Dashboard guest |
|---|---|---|---|---|
| Discover project | All | Joined | Joined | No |
| Manage members, sources and shares | Yes | No | No | No |
| Edit private drafts | Any draft | Own only | No | No |
| Publish or replace a project publication | Review every data source | No | No | No |
| Open dashboard results | Source access required | Project publications, own drafts with source access | Project publications | Directly shared publication only |
| Inspect schema or SQL, query, export query results | Source access required | Source access required | No | No |
| Schedule delivery | Legacy dashboards only (all pinned sources required) | Legacy dashboards only (own dashboard, delivery grant and all pinned sources) | No | No |

**Source access** requires an active link between the project and connection
and an explicit authorization for that user to use that connection in that
project. Check every referenced source, including for admins. Managing a
connection does not authorize running it. Require source access for data
cards in drafts and for reading saved queries and models. Only the owning
author or an admin can change a definition, and both need source access.
Check the object's owning project even on direct lookups. A project grant
must never create an installation-wide connection grant or vice versa.
Removing a project grant leaves any independent installation grant intact.
That grant can still authorize SQL against the database, but cannot open
the project's saved definitions.

Publishing requires an admin to review the audience, layout, cards and pinned
query revisions with access to the affected sources. Keep new dashboards
private until explicitly published for a chosen audience or delivery channel.
Project readers and authors can see explicitly published project dashboards.
A direct grant only covers the named dashboard. Both audiences see its
current published dashboard. Removing the project audience leaves direct
shares intact. A draft edit never silently changes a publication: while any
project publication, direct dashboard grant, schedule, delivery grant, or
active embed grant exists, dashboard edits are rejected until those paths are
withdrawn. Reject stale share or publication reviews with `409`.

`GET /api/projects/:id/publications` is administrator-only and returns
`{dashboard_id,name,published,published_at,direct_viewers}` for each dashboard
in the project. `direct_viewers` contains `{user_id,name,email}` records for
the dashboard's direct grants. To publish, first read `share_snapshot` from
`GET /api/dashboards/:dashboardId`, review the dashboard, then send
`PUT /api/projects/:id/publications/:dashboardId` with
`{ "dashboard_snapshot": "<32-character snapshot>" }`. The administrator
must have explicit project source access for every data widget; text-only
dashboards need no source grant. A stale snapshot returns `409`. Repeating a
publish with the same current snapshot is idempotent. `DELETE` withdraws only
the project publication; direct grants remain effective. All three routes
require a current administrator role and are audited as administrative
changes.

The published view returns only approved display fields and pinned widget
results. It grants no source access, SQL, raw drill-through, export or
delivery privileges. An author's separate source permissions still apply in
the editor. An embed token remains an independent, expiring capability for
one dashboard. It cannot list projects.

Scheduled reports, manual report runs and embeds must use the current
publication approved for that channel, including its exact layout, widgets
and pinned query revisions. Deny execution if approval is missing or
withdrawn. Never fall back to a live draft. Verify that the publication
and authorization still match before sending a report or returning embedded
results. Discard in-flight results if either changed.

### Two projects using the same connection

Projects A and B both use connection C. Each has a dashboard named Sales.
Use IDs for all checks. The projects share one database identity, so anyone
allowed to run SQL on C can read whatever that identity can read. Use
different restricted database identities if the teams need different rows
or tables.

| Change | Expected result on the next request |
|---|---|
| An editor joins A as an author | Can create a blank draft. Cannot inspect C or run SQL. |
| Grant that author use of C in A | Can query C in A. Cannot open B's saved work, even by ID. |
| A viewer joins A as a reader and receives a direct share of A's Sales | Can open A's project publications and A's Sales. Cannot see B or query C. |
| Remove the viewer from A | The direct Sales share still works. Project navigation and other publications disappear. |
| Revoke the remaining direct share | Sales and its widget results are inaccessible, including from cache. |
| Start with both grants and revoke the direct share first | Sales stays visible if published to A. Removing membership closes the remaining path. |

Show all surviving access paths before revocation. A suspended or removed
account loses all user access. Recheck permissions before serving cached
results, running a job or sending a report. A role change must invalidate
incompatible privileges. Removing membership clears project source and
delivery rights so rejoining cannot revive them. Removing a user's source
permission stops their source operations, including their alerts. Only an
authorized query owner or admin can configure an alert on a pinned revision.
Unlinking C from A stops all dependent execution in A, including published
widgets, embeds and background jobs. B is unaffected.

### Upgrade and rollback

Preserve existing IDs, URLs, creators, grants, query revisions and widget
pins. Existing objects retain their current access rules until deliberately
assigned to a project after review. Never infer membership from a setup name,
a connection grant or a dashboard share. Keep ambiguous records under their
existing restrictions for administrator review. A missing creator stays
unset until an admin explicitly assigns an owner. Move a dashboard and its
dependencies together. If a query or model is still used outside that set,
defer the move until the references are resolved. Never fall back to legacy
access for a project object.

Before upgrading, freeze changes and record the current access matrix and
active jobs. Pause jobs, back up metadata and rehearse a restore with the
matching release and separately protected keys. Both schedulers start with
the API. Before starting it on upgraded or restored metadata, verify that
schedules and threshold alerts are disabled. The bundled
restore pauses schedules only. Disable restored alerts in the isolated
metadata store before startup. Compare both allowed and denied operations
after migration, including private drafts, direct links, embeds, alerts
and scheduled reports. Discard old cache entries.
Keep delivery disabled until owners, grants and recipients are verified.

If the comparison fails, keep traffic paused. Use the
[release recovery procedure](docker/release/README.md#before-upgrade) to
restore the prior backup into clean storage with its matching release and
encryption key. The bundled restore removes pending invitations and rotates
the JWT signing key, invalidating sessions and signed embed tokens. Reconcile
later changes, especially revocations, before reopening access, reissuing
invitations or replacing approved embed links. Never start the older
application on migrated metadata.
