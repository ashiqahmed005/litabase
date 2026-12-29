# Litabase User-Journey Report

**Reviewer:** Tom — first-time analyst / UX-QA reviewer
**Date:** 2026-12-26
**Build:** `main` at `7f66b92` (`LITA-407: publish versioned release and migration guide (#112)`)
**Scope:** First-run install, admin bootstrap, sample project, read-only PostgreSQL source, table browsing, table-draft dashboard, projects/dashboards, SQL/revisions, sharing, schedules/alerts, MCP agent, embed SDK, and failure/recovery.

## Verdict

**Not ready for a first-time analyst.**

The product's basic analysis primitives work: the sample project is isolated and usable, valid SQL results matched direct SQL against the source database, a viewer could open only the published project dashboard and had no edit controls, the MCP endpoint correctly restricted tools to read-only metadata, and a signed dashboard embed rendered once served behind the production Nginx configuration. Source recovery after an outage also worked with a manual refresh.

What does not hold together is the handoff between those primitives:

- A first-time upload/preview of a plain PostgreSQL table produces a dashboard that **silently excludes non-completed rows** and shows a subtly wrong total with no filter indicator on the running dashboard.
- Date-only columns are **shifted back one day** in table preview and draft date ranges.
- The obvious Connections page creates connections that immediately reject Test and Browse with a permissions error, while the project setup wizard has a separate TLS-related failure mode with a generic message.
- Schedules, Threshold Alerts, and Embeds all **offer project resources in the UI and then reject them with 403/404**, even though `API.md` says those channels are legacy-only.
- A viewer of a published project dashboard is shown export controls and successfully downloads CSV exports, contradicting the documented "no export" rule.
- The documented local dev quick start cannot render a signed embed (it loads the normal login page inside the iframe); the embed only worked after building the frontend and adding a production-style Nginx container.

There is a strong foundation, but the default path repeatedly misleads the user about either their data or their permissions. These are trust-breaking defects for a BI tool, not polish issues.

### Severity legend

| Severity | Meaning in this report |
|---|---|
| **Critical** | Silent wrong data or security/permission contract violation on a normal path. |
| **High** | Blocks a core workflow or presents a major control that cannot work as shown. |
| **Medium** | Materially misleading behavior or a blocked feature with a non-obvious workaround. |
| **Low** | Clutter, friction, or a local navigation/state defect. |

**Findings summary:** 1 Critical, 7 High, 5 Medium, 2 Low (15 total).

### What held up

- Sample project opened in isolation and rendered its dashboard.
- Valid SQL returned correct numbers for the synthetic `orders` table: `completed 9 / units 120 / revenue 2456.00`, `pending 2 / 4 / 199.96`, `refunded 1 / 1 / 9.50`; these matched direct SQL.
- Table preview showed all 12 seeded rows and 5 tables, including awkward names (`public.Order Items — Q1 (2026)`, `public.weird table! 100%`) without breaking the table list.
- Project publication to viewer Quinn was enforced: Quinn saw only the published dashboard, had no edit controls, and was denied the SQL editor.
- MCP `tools/list` exposed only the four authorized read-only tools; `run_sql` returned `Unknown tool`; tool responses contained metadata/card definitions, no credentials or raw sampled rows.
- Embed rendered under the production-style Nginx config; disabling a grant worked.
- After the source database was restored, one manual dashboard Refresh returned all four cards in ~3.6 s.

---

## Test environment and method

- Ran a throwaway worktree at `/private/tmp/litabase-ux-main` on `main` @ `7f66b92`.
- Because pre-existing local stacks occupied ports 3000/5432/5433/5173, only port configuration was changed locally in the worktree: app Postgres `15432`, example DB `15433`, backend `13000`, Vite `15173`, and a local backend `.env`. **No application code was changed.**
- Used a persistent Playwright browser profile so reloads matched a real user's active-project state; screenshots at 1440×900 desktop and 390×844 phone in light and dark themes.
- Synthetic source: PostgreSQL 16 container `litabase-ux-source` on `localhost:15434`, database `ordersdb`, a read-only login, 8 customers, 6 products, 12 orders, plus null/quote/unicode/XSS test strings. Seed SQL is in `qa-artifacts/user-journey-2026-12-26/scripts/seed.sql`.
- Read `README.md` and `API.md` only for setup/contracts; functionality was driven through the UI. Source was read afterward only to explain likely causes.
- Disposable synthetic accounts, setup token, agent token, and embed tokens are omitted from this report. Agent-token screenshot was replaced with the post-modal view before completion.
- Evidence root: `qa-artifacts/user-journey-2026-12-26/`.
- Elapsed clock started at `2026-12-26T02:39:18Z` and was stored in `/tmp/litabase-ux-clock.txt`. Local stack bring-up included resolving the port collisions above, so the install milestone is an upper bound for a clean machine.

---

## Journey table

| # | Journey step | Outcome | Elapsed from first command | Key evidence |
|---|---|---|---|---|
| 1 | Install / start local stack | Stack came up after port overrides; login screen rendered. `dev.sh` printed hard-coded default ports even when overridden. | Login visible **+6m57s** (`02:46:15Z`) | `screenshots/01-login-desktop-light.png`; `/tmp/litabase-ux-dev.log` |
| 2 | Bootstrap admin | First user registered as admin via UI setup code. | Registered **+7m14s** (`02:46:32Z`) | `screenshots/02`–`04`; `state/events.ndjson` (`register`) |
| 3 | Sample project | Opened sample project; isolated sample dashboard rendered; no cross-contamination. | Opened **+7m34s** (`02:46:52Z`) | `screenshots/05`–`06`; `events.ndjson` (`sample`) |
| 4 | Connect read-only PostgreSQL source | Created `Orders Live`; default TLS-on gave generic failure; TLS-off connected and showed 5 tables. | Connected **+15m16s** (`02:54:34Z`) | `screenshots/16`–`21`; `scripts/08`, `09`, `46`; `events.ndjson` |
| 5 | Browse tables / preview | Browsed 5 tables; preview showed 12 `public.orders` rows; DATE column displayed shifted by one day. | Preview **+17m15s** (`02:56:33Z`) | `screenshots/24`–`28`; `events.ndjson` (`table-preview-orders`) |
| 6 | Table-draft dashboard | Generated draft and saved `Orders Overview`; generated cards silently filtered to `status='completed'`; date range off by one day. | Draft **+18m04s**; saved **+18m28s** | `screenshots/29`–`30`; `scripts/13`–`15`; generated SQL in app DB |
| 7 | Projects / dashboards lists | Project picker and dashboard list work, but published dashboard still labelled "Private draft". Clicking "Project setup" from legacy scope resumed old project's tables. | Checked **+33m26s** | `screenshots/68`; `state/final-checks.json`; `state/project-setup-resume.json` |
| 8 | SQL / revisions | Valid SQL ran and saved; invalid SQL showed generic 500. Dashboard History failed on published project dashboard; legacy dashboard versions saved but preview printed literal `null`. | Query saved **+19m06s**; versions tested **+30m06s** | `screenshots/32`–`34`, `57`, `57b`, `65`, `69`; `events.ndjson` |
| 9 | Sharing | Invited Quinn, added project reader, published dashboard; Quinn saw only published dashboard read-only; Quinn could export CSV. | Quinn registered **+19m48s**; published **+20m05s**; viewer read **+20m22s**; export **+32m14s** | `screenshots/36`–`45`, `67`; `state/quinn.json`; `state/quinn-exports.json` |
| 10 | Schedules / alerts | Schedule modal listed project dashboard, create returned 403 `Insufficient permissions`. Alert modal listed project queries, create returned 403 `Query or source is unavailable`. | Schedule attempt **+20m44s**; alert attempt **+21m47s** | `screenshots/46`, `47`, `49`, `50`, `70`, `71`; `state/final-checks.json` |
| 11 | MCP / Connected Agents | Created and connected `Tom QA Agent`; token worked against `/api/mcp`; four read-only tools responded; `run_sql` rejected. | Connected **+23m16s** (`03:02:34Z`) | `screenshots/51`–`55`; `state/mcp-tools.json`; `events.ndjson` |
| 12 | Embed SDK | Grant created; dev URL rendered main app login inside iframe and "Unable to load this embedded dashboard"; production-style Nginx served embed correctly. Project dashboard listed under Embeds then returned "Dashboard not found". | Grant **+27m42s**; embed rendered **+31m04s** (`03:10:22Z`) | `screenshots/56`, `60`–`64`, `66`, `72`; `scripts/35`–`40` |
| 13 | Failure / recovery | Stopped source DB. First Refresh returned cached "Refreshed 4 query cards" success; after 12 s cache expiry, all four cards failed with generic `Internal server error`; after restart, Refresh recovered all four in ~3.6 s. | Outage **+26m21s**; recovered **+26m26s** (`03:05:44Z`) | `screenshots/58`, `59`; `events.ndjson` (`source-down`, `source-down-real`, `source-recovered-real`) |

Additional final route checks completed at **+33m26s** (`03:12:44Z`). Supplementary repro checks (TLS, setup resume, accessibility quick scan, viewer export detail) ran through about **+43m**; report compiled afterward.

---

## Findings

### F01 — Source setup defaults to TLS-on and returns the same generic error for TLS mismatch and bad credentials

- **Severity:** High
- **Step:** 4 — Connect read-only PostgreSQL source
- **What happened:** The project setup wizard pre-checked **Verify TLS**. Submitting a working localhost PostgreSQL source (which does not support TLS) produced:
  > `Connection failed. Check the host, TLS, credentials and read-only permissions.`

  Unchecking TLS and resubmitting connected immediately and moved to the table list. A directly reproduced test with TLS checked failed with the same generic message; the same message also appeared for a deliberately wrong password, so the user cannot tell whether the problem is TLS, password, host, or permission.
- **Expected:** An actionable error such as "The server does not support SSL/TLS connections. Disable Verify TLS for this server or use an SSL-enabled endpoint", with auth failures and unreachable hosts reported distinctly. For localhost/plain local Postgres, the wizard should not lead users into a dead end without a TLS hint.
- **Evidence:** `screenshots/18-source-form-desktop-light.png`, `19-source-bad-password-desktop-light.png`, `73-source-tls-on-wait-desktop-light.png`, `scripts/08-setup-source-flow.cjs`, `09-setup-source-tls-off.cjs`, `46-tls-repro.cjs`; `events.ndjson` (`setup-bad-password`, `setup-good-source`, `setup-good-tls-off`, `tls-repro`).
- **Suspected cause:** `setupController.js` catches every `listTables` error and replaces it with one `ValidationError`. The frontend sets `tls.checked = true` unconditionally for new sources.
- **Suggested fix:** Map connector errors to safe, specific messages (TLS unsupported, authentication failed, host unreachable/DNS, timeout, permission denied). Add a "Server does not use TLS" hint and, after a TLS-unsupported failure, offer a one-click "Retry without TLS" option. Keep TLS as a secure default if desired, but stop masking the cause.

### F02 — Saving a connection on the Connections page creates an ungranted connection that immediately fails Test and Browse with 403

- **Severity:** High
- **Step:** 4–5 — Connect source / browse tables
- **What happened:** Using the main **Connections → New Connection** form, every save returned `Connection saved!` with no validation phase. A good read-only login, a wrong password, a wrong host, and a write-capable login all appeared to save successfully. Clicking **Test** then showed `Insufficient permissions` (HTTP 403); **Browse tables** showed:
  > `You no longer have access to this table or source. Return to your sources to open another one.`

  The connection could not be tested or browsed. The only working path was the separate **Project setup** wizard (which automatically links/grants the source to the project) or self-granting through the obscure `Administration → Members → My access` dialog.
- **Expected:** A user who creates a connection should be able to test and browse it, or the UI should route them into the project setup flow. A connection with invalid credentials should not be reported as saved without a validation warning. Write-capable credentials should be rejected clearly.
- **Evidence:** `screenshots/07`–`13` (connection form and list), `22-connections-scoped-desktop-light.png`, `23-connection-test-success-desktop-light.png`, `24-tables-list-desktop-light.png`; `scripts/04-add-connection.cjs`, `04b-connections-list.cjs`, `04c-test-connections.cjs`; `events.ndjson` (`connection-attempt`, `test-connection`).
- **Suspected cause:** In legacy scope `frontend/js/features/connections.js::_handleSave` only links and grants the source when an active project is set. In legacy scope it inserts a connection row without a `connection_grants` row; connection test/browse middleware requires that grant for admin/editor. The project wizard does create the grant.
- **Suggested fix:** Auto-grant the creator on legacy connection creation or remove the standalone legacy creation path in favor of project setup. Validate credentials on save or immediately after, surface read-only vs write-capable login failures, and never show "Connection saved!" followed by a 403 on the next natural click.

### F03 — Table-derived dashboards silently filter every suggested card to `status = 'completed'`, changing totals and row counts without showing a filter on the dashboard

- **Severity:** Critical
- **Step:** 6 — Table-draft dashboard
- **What happened:** Generating a dashboard from `public.orders` produced four suggested cards (Summary, Monthly trend, By region, orders detail). All four silently included `WHERE "status" = 'completed'` in the generated SQL, even though the table preview had just shown 12 rows across completed/pending/refunded. After saving:
  - Summary showed **120** instead of the all-row `SUM(quantity)` = **125**.
  - `orders detail` returned/displayed only the **9 completed** rows.
  - The running dashboard showed no filter indicator; the Summary card only showed `value Orders Overview · Summary`. The filter was visible only by drilling into a generated card setting or reading the generated SQL.
  - The MCP tool `suggest_table_cards` for the same table returned `status_column: null` and a "By status" card, confirming the silent completion filter is injected by the interactive draft flow rather than inherent to the table.
- **Expected:** No implicit business filter on a table-derived dashboard unless the user selects one. If a default filter is offered, it must be visible on the draft and persisted as a visible filter chip/summary on the saved dashboard and cards, with an obvious way to clear it.
- **Evidence:** `screenshots/25-table-orders-preview-desktop-light.png` (all 12 rows including pending/refunded), `29-table-draft-dashboard-desktop-light.png`, `30-orders-overview-dashboard-desktop-light.png` (Summary 120); `events.ndjson` (`table-draft`, `draft-save`); generated query SQL in the throwaway app DB:

  ```sql
  -- Orders Overview · Summary
  SELECT SUM("quantity") AS "value" FROM "public"."orders" WHERE "status" = 'completed'
  -- Orders Overview · orders detail
  SELECT ... FROM "public"."orders" WHERE "status" = 'completed' ORDER BY "order_date" DESC, "order_id" ASC LIMIT 100
  ```

  Direct source SQL: `SUM(quantity)` across all 12 rows = 125; completed rows = 9 rows / 120 units. `state/mcp-tools.json` shows MCP suggestion `status_column: null`.
- **Suspected cause:** `backend/src/services/tableDraft.js::findCompletedStatus` scans category values for a literal `completed` and `buildSuggestions` applies it to every card's base settings.
- **Suggested fix:** Remove the automatic completed-status default, or make it an explicit opt-in. If existing dashboards already contain this filter, add a visible "Filtered to completed" indicator and a migration/review notice. Add a regression test asserting that a table draft for a mixed-status table preserves all rows and totals.

### F04 — DATE-only columns are shifted back one day in table preview and table-draft date ranges

- **Severity:** High
- **Step:** 5–6 — Browse table / create draft
- **What happened:** PostgreSQL `date` values displayed as UTC timestamps shifted by −1 day / 22:00 local-previous-day:
  - Source value `2026-01-05` appeared in table preview as `2026-01-04T22:00:00.000Z`.
  - The actual `order_date` range is `2026-01-05` to `2026-03-31`; the table draft's **DATE RANGE** tile showed `2026-01-04 to 2026-03-30`.
  - MCP `suggest_table_cards` reported the same shifted `date_range: { min: '2026-01-04', max: '2026-03-30' }`.
  - A null `order_date` row also appeared in trend output as its own group; that part is valid data, but the date shift affects grouping/display trust.
- **Expected:** A `date` column is displayed exactly as the database date (`2026-01-05`, no time or timezone conversion). Date ranges use the same calendar dates.
- **Evidence:** `screenshots/25-table-orders-preview-desktop-light.png` (visible `2026-01-04T22:00:00.000Z` values), `29-table-draft-dashboard-desktop-light.png` (DATE RANGE `2026-01-04 to 2026-03-30`); `state/mcp-tools.json` (`date_range`); direct source SQL min/max `2026-01-05` / `2026-03-31`.
- **Suspected cause:** The app host timezone was UTC+2 in this session; PostgreSQL `date` is parsed into a JS `Date` at local midnight and serialized/displayed in UTC, moving it to the previous day at 22:00Z. `tableDraft.js` `toDateString` also formats `Date` with `toISOString().slice(0,10)`.
- **Suggested fix:** Configure date-only columns to remain `YYYY-MM-DD` strings (for example a pg type parser for OID 1082) and render DATE values without timezone conversion; add tests under non-UTC timezones.

### F05 — SQL and database failures collapse into a generic `Internal server error` with no diagnostic or remediation

- **Severity:** Medium
- **Step:** 8, 13 — SQL editor / dashboard failure
- **What happened:** Running `SELECT * FROM missing_table;` in the SQL editor returned HTTP 500 and a toast/area `Internal server error`; no indication whether the table was missing, SQL syntax was wrong, or permissions failed. With the source database stopped, every dashboard card showed `Internal server error` under a terse `Refreshed 0 of 4 query cards; 4 failed.` — no "source unavailable" message, retry hint, or distinction between connection outage and bad SQL.
- **Expected:** Safe but specific database error messages: missing relation/table, syntax error near position, authentication/permission failure, source unreachable, timeout. For a source outage, a dashboard-level banner "Source `Orders read-only` is unreachable; showing last results / retry" is more useful than four identical 500 cards.
- **Evidence:** `screenshots/33-sql-invalid-query-error-desktop-light.png`, `58-dashboard-source-down-desktop-light.png`; `scripts/17-sql-run-save.cjs`, `31-failure-real.cjs`; `events.ndjson` (`source-down-real`).
- **Suspected cause:** Global error handling turns unhandled connector errors into a generic 500 body; dashboard card errors only render the generic message.
- **Suggested fix:** Classify connector/pg errors into typed `AppError`s with safe messages and status codes (400/422 for query errors, 502/503/504 for source availability). Surface those messages in the editor and per-card error states, with a dashboard-level source-status banner.

### F06 — Manual Refresh reports success from a 10-second cache while the source database is down

- **Severity:** Medium
- **Step:** 13 — Failure/recovery
- **What happened:** After stopping the source container and immediately clicking **Refresh**, the dashboard displayed `Refreshed 4 query cards.` with populated results and no hint they were cached or stale. Only after waiting 12 seconds for the 10-second query cache TTL and refreshing again did all four cards fail with `Internal server error`. The cache state is indistinguishable from a live query result in the UI.
- **Expected:** A manual Refresh button should force a live query or explicitly display "Cached result (age) — source status unknown" with a cache badge. A stale cached success must not be reported as a just-refreshed live result while the source is offline.
- **Evidence:** `events.ndjson` (`source-down` reported `Refreshed 4 query cards` while the container was stopped; `source-down-real` after 12 s reported 4 failures; `source-recovered-real` elapsed 3572 ms); screenshots `58`, `59`; `scripts/30-failure-recovery.cjs`, `31-failure-real.cjs`.
- **Suspected cause:** `backend/src/services/queryResultCache.js` caches results for 10,000 ms keyed by query/revision/source; the Refresh action uses the same cached execution path without bypassing or marking cache hits.
- **Suggested fix:** Bypass cache for explicit Refresh or expose `X-Query-Cache` status in UI and label cached results with age. Keep automatic polling cache-friendly if needed.

### F07 — Schedules offers project dashboards and then fails with a 403 `Insufficient permissions`

- **Severity:** High
- **Step:** 10 — Schedules
- **What happened:** In project scope (`Orders Live`), opening **Schedules → New Schedule** showed `Orders Overview` as the only dashboard option. Filling valid schedule name, cron `0 9 * * *`, and recipient, then clicking **Create Schedule**, returned toast `Insufficient permissions` (HTTP 403); the modal stayed open with no explanation. `API.md` states report delivery applies only to legacy dashboards and project dashboards cannot use report delivery. No UI in the project flow explains this or points to a legacy-only path.
- **Expected:** Either project dashboards are schedulable (the intuitive expectation from the button appearing in project context), or project dashboards are not offered in the schedule picker and the page clearly states that scheduled reports currently work only in the legacy dashboards scope, with a direct link/switch. Never let a user complete a form only to receive a raw 403.
- **Evidence:** `screenshots/46-schedule-modal-desktop-light.png`, `47-schedules-list-desktop-light.png`, `70-schedule-create-403-desktop-light.png`; `state/final-checks.json` (`schedDashOptions`, `schedAfterCreate`); `scripts/22`, `23`, `43`; `API.md` lines 103–105, 584–589.
- **Suspected cause:** Frontend schedule picker queries all dashboards (including project-owned) while backend schedule creation enforces legacy-only delivery rules.
- **Suggested fix:** Filter the dashboard picker to eligible legacy dashboards on the server or clearly disable project dashboards with an explanation; alternatively implement project-dashboard delivery. Add an empty state explaining legacy-only behavior and a link to switch scope.

### F08 — Threshold Alerts offers project queries (including generated card queries) and then fails with a 403

- **Severity:** High
- **Step:** 10 — Threshold Alerts
- **What happened:** **Threshold Alerts → New Alert** listed all project saved queries: `Orders by status` and the four auto-generated `Orders Overview · …` queries. Submitting a valid alert (`High completed units`, query `Orders by status`, column `units`, operator `Greater than`, threshold `100`, hourly cron) returned toast `Query or source is unavailable` (HTTP 403); modal stayed open and no alert was created. `API.md` says project saved definitions are not exposed through alerts.
- **Expected:** Same as F07: hide project queries or support project-scoped alerts; explain when a query is not eligible for alerts rather than accepting a complete form and failing with a generic 403.
- **Evidence:** `screenshots/49-alert-modal-desktop-light.png`, `50-alerts-after-create-desktop-light.png`, `71-alert-create-403-desktop-light.png`; `state/final-checks.json` (`alertQueryOptions`, `alertAfterCreate`); `scripts/24`, `25`, `43`; `API.md` lines 103–105.
- **Suspected cause:** Alert query picker lists project queries unfiltered, while `alertRepository`/middleware grant checks only recognize legacy connection grants and project-owned queries are excluded.
- **Suggested fix:** Restrict the picker to eligible legacy queries or support project alerts with project source access. Provide a page-level note and disable creation with an explanatory message for ineligible queries.

### F09 — Embeds lists project dashboards and then opens a modal that says `Dashboard not found`

- **Severity:** High
- **Step:** 12 — Embed SDK / Administration → Embeds
- **What happened:** Administration → Embeds listed `Legacy Embed Demo`, `Orders Overview` (project dashboard), and `Sample sales dashboard`, each with a **Manage embeds** button. Clicking **Manage embeds** for `Orders Overview` opened the Dashboard embeds modal with an inline red error `Dashboard not found` (HTTP 404). The modal controls (parent origin, link expiry, Create signed link) were still visible but unusable. `API.md` says project dashboards are not exposed through embed grants.
- **Expected:** Only embeddable legacy dashboards appear in this list, or project dashboards show a clear disabled state ("Project dashboards are not embeddable"). The modal should never open on a dashboard that its own API rejects as not found.
- **Evidence:** `screenshots/56-embed-modal-desktop-light.png`, `72-embed-project-dashboard-not-found-desktop-light.png`; `state/final-checks.json` (`embedRows`, `projectEmbedModal`); `scripts/29`, `43`; `API.md` lines 103–105.
- **Suspected cause:** Admin Embeds tab enumerates all dashboards (including project-owned), while `embedGrantController` `GET /dashboards/:id/embed-grants` throws `NotFoundError('Dashboard not found')` when `dashboard.project_id` is set.
- **Suggested fix:** Filter the admin list by the same eligibility rule as the controller, or implement embed support for project publication. For ineligible dashboards, show the reason inline instead of a 404 modal.

### F10 — Following the dev quick start for embedding renders the normal app login page inside the iframe and fails without an actionable error

- **Severity:** Medium
- **Step:** 12 — Embed SDK sample
- **What happened:** With the documented dev stack (`Vite :15173`), a signed embed link `http://localhost:15173/embed/<grant>/<dashboard>#<token>` was pasted into the runnable `examples/embed-sample` page. The sample showed `Unable to load this embedded dashboard.` and the iframe displayed the normal Litabase **Login** screen. No error explained that the dev server does not serve the embed shell. After building the frontend and launching a separate Nginx container with `docker/nginx.conf` (`/embed/` route serving `embed.html`, backend proxied), the same flow rendered the dashboard (`Dashboard loaded.`, three text cards). The sample host also requires an HTTPS parent origin and a locally trusted/ignored self-signed certificate.
- **Expected:** The documented quick-start workflow should include a working `/embed/` route (or the README/sample should clearly state embedding requires the production Nginx bundle). The SDK/sample should surface an actionable error ("This origin is not serving the embed shell; use the bundled Nginx build") instead of silently mounting the app login page inside the embed frame.
- **Evidence:** `screenshots/64-embed-sdk-sample-desktop-light.png` (iframe shows login page + "Unable to load this embedded dashboard"), `66-embed-sdk-nginx-desktop-light.png` (working embed via Nginx); `scripts/36-embed-sdk-test.cjs`, `40-embed-sdk-prodnginx.cjs`; `frontend/vite.config.js` serves `/sdk/litabase-embed.js` but has no `/embed/` HTML route; `docker/nginx.conf` location `^~ /embed/`.
- **Suspected cause:** Vite's SPA fallback serves `index.html` for `/embed/...`, while only `docker/nginx.conf` maps `/embed/` to `embed.html` and the frame-policy endpoint. README's quick start describes `./dev.sh`, but the embed section does not flag the production-only shell requirement.
- **Suggested fix:** Add a Vite middleware/rewrite for `/embed/...` to serve the embed shell in dev, or document and script a reproducible one-command production embed demo. Add an explicit detection/error in the SDK when the loaded shell is the main app instead of the embed shell.

### F11 — A viewer of a published project dashboard can export CSV data despite the "no export" contract

- **Severity:** High
- **Step:** 9 — Sharing / published dashboard
- **What happened:** Quinn (viewer, project reader, no source/SQL access) opened the published `Orders Overview` dashboard. The chart cards exposed `PNG`, `SVG`, `CSV`, and `Fullscreen` buttons. Clicking the two visible CSV buttons downloaded `Monthly-trend.csv` and `By-region.csv` (4 data rows each, including category values and numeric totals) with toast `CSV exported`. `API.md` states: "The published view returns only approved display fields and pinned widget results. It grants no source access, SQL, raw drill-through, export or delivery privileges."
- **Expected:** Export controls should be absent or disabled in published/embed read-only contexts unless export is explicitly granted, and the server/API should enforce the contract rather than relying on hidden buttons. The project publication review modal even says "It does not grant SQL, source, export, or delivery access."
- **Evidence:** `screenshots/44-quinn-published-dashboard-desktop-light.png` (viewer controls including CSV/PNG/SVG), `67-quinn-export-attempt-desktop-light.png`; `state/quinn-exports.json` (downloaded `Monthly-trend.csv`, `By-region.csv`; 4 rows each); `scripts/42-quinn-export.cjs`, `45-quinn-export-detail.cjs`; `API.md` line 627 and lines 631–633; publication review text in `screenshots/40-publish-confirm-desktop-light.png`.
- **Suspected cause:** The published dashboard renderer reuses the normal widget toolbar/export handlers and client-side chart export. The export is generated client-side from results already delivered to the viewer, so the API can't distinguish viewer export without a policy check/feature flag.
- **Suggested fix:** Gate export UI + behavior by view capability (`canExport` false for published/embed viewer views), and document/enforce server-side policy for any data-download endpoints. Add a test asserting no export buttons and no CSV download for a viewer on a published project dashboard.

### F12 — Publishing/direct sharing is not discoverable from the dashboard, and the dashboard list keeps calling a published dashboard a private draft

- **Severity:** Medium
- **Step:** 9 — Sharing / projects and dashboards list
- **What happened:** The new-dashboard modal says "Share or publish it when you are ready for others to view it." The running dashboard toolbar has `Refresh`, `History`, `+ Add Widget`, and `Delete` — no **Share** or **Publish** button. Publishing to project members is only found under `Administration → Project access`; direct dashboard grants are only under `Administration → Members → Access`. After publication to project members, the dashboard list still displayed:
  > `Private draft from public.orders (12 rows analyzed). Private until shared or scheduled.`
  
  The publication status/audience was not visible on the list or the dashboard itself.
- **Expected:** A visible **Share/Publish** action on the dashboard (or a clear "Publish from Administration → Project access" link), and a persistent publication state chip on the dashboard/list ("Published to project readers · 1 viewer", "Private draft"). The word "scheduled" in private copy also overpromises in light of F07.
- **Evidence:** `screenshots/30-orders-overview-dashboard-desktop-light.png` (toolbar no Share), `41-project-published-desktop-light.png` (publication success in Administration), `68-dashboards-list-project-desktop-light.png`; `state/final-checks.json` (`dashListText`); `scripts/20-share-publish.cjs`, `32-legacy-dashboard.cjs`, `43-final-checks.cjs`.
- **Suspected cause:** Publication state lives in `project_publications`/`direct dashboard grants`, while the dashboard list renders only the legacy draft flag/description.
- **Suggested fix:** Add a Share/Publish entry point from the dashboard and list with audience/status details; update list and dashboard status labels after publication; replace misleading "Private until shared or scheduled" copy with an accurate state. Keep direct-grant controls discoverable without requiring admin-menu archaeology.

### F13 — Version history cannot save on a published project dashboard and gives an unexplained 403

- **Severity:** Medium
- **Step:** 8 / 13 — Dashboard History / revisions
- **What happened:** On published `Orders Overview`, opening **History** and clicking **Save version** produced an HTTP 403 with no toast, while the modal showed only the sentence `Withdraw dashboard shares before editing this publication history.` No withdraw action or link appeared. Separately, on a legacy dashboard (`Legacy Embed Demo`) after disabling its embed grant, version history did save v1 and v2 and restored previews, but the version preview printed a literal `null` line above the note. The legacy dashboard workflow showed versioning itself can work.
- **Expected:** Either allow immutable version snapshots of published dashboards (snapshots don't change the live publication) or, if versioning must be blocked while published, say so before opening the editor, disable **Save version**, and link directly to the publication/withdraw control. Remove literal `null` from the preview.
- **Evidence:** `screenshots/57-dashboard-history-desktop-light.png`, `57b-dashboard-history-saved-desktop-light.png`, `65-dashboard-versions-desktop-light.png`; `events.ndjson` (`dashboard-versions` for legacy showing v1/v2 and `null` preview line); `scripts/30-failure-recovery.cjs`, `38-versions-test.cjs`; `API.md` lines 601–604.
- **Suspected cause:** Dashboard owner guard rejects any dashboard with active publication/grant/schedule/embed rows. History UI preflight detects the condition for text but does not disable `history-save-btn` or provide a navigation link; preview renders one nullable field without a truthiness guard.
- **Suggested fix:** Decouple immutable history snapshots from live-publication edits (allow snapshot creation without altering publication), or disable with a clear call-to-action linking to the publication withdrawal UI. Fix null preview rendering.

### F14 — Auto-generated dashboard card queries pollute Saved Queries and are offered for deletion like user queries

- **Severity:** Low
- **Step:** 8 — SQL / saved queries
- **What happened:** Saving `Orders Overview` created four internal card queries (`Orders Overview · Summary`, `Orders Overview · Monthly trend`, `Orders Overview · By region`, `Orders Overview · orders detail`). In **Saved Queries**, they appeared alongside the user-authored `Orders by status` with the same `Open in Editor` and `Delete` buttons and no badge distinguishing generated dashboard internals from reusable queries. The page is now dominated by internals (4 of 5 entries).
- **Expected:** Generated card queries should be grouped/collapsed under the dashboard, marked read-only, or hidden from the top-level Saved Queries list unless explicitly promoted to a reusable query. If deletion is allowed, warn when a dashboard depends on the query.
- **Evidence:** `screenshots/69-saved-queries-project-desktop-light.png` (and phone/dark variants), `state/final-checks.json` (`savedQueriesText`, `savedQueriesButtons`); generated SQL for those names in the throwaway app DB; `scripts/43-final-checks.cjs`.
- **Suspected cause:** Table-draft creation saves each rendered card as a normal row in `queries`; the Saved Queries page lists all queries in scope regardless of origin/reference.
- **Suggested fix:** Add a source/origin flag or ownership reference for generated card queries and hide/label them in Saved Queries; block or warn on deletion of queries referenced by dashboard widgets.

### F15 — "Project setup" resumes the previous project's source instead of opening setup, even when viewing "Existing dashboards"

- **Severity:** Low
- **Step:** 1 / 7 — Navigation / Projects
- **What happened:** After finishing `Orders Live` setup, selecting `Existing dashboards` in the project switcher and clicking sidebar **Project setup** navigated directly to `/#/tables?project=cb269297-…&connection=5583db02-…` (Orders Live's table browser) instead of opening setup or a new-project chooser. No modal opened. Only the header **+ New project** button opened the new-project modal. The persisted `setup_progress` row for Orders Live caused `/setup` to resume the previous connection.
- **Expected:** A button labelled **Project setup** should start/choose setup for the current context, or be labelled **Resume Orders Live setup** when it resumes. Selecting `Existing dashboards` should not be silently overridden by a previous project's setup state. Completed setup progress should be cleared.
- **Evidence:** `state/project-setup-resume.json` (`before.switcher: ""`; after click URL jumps to Orders Live tables; no modal); `scripts/46e-debug.cjs`, `48-project-setup-resume.cjs`; `setup_progress` row for the admin user in the throwaway app DB.
- **Suspected cause:** `initSetup` sends `GET /setup` without a project id; controller returns latest `setup_progress` connection and frontend calls `openTableBrowser`; completed progress is not cleared and current scope is not applied.
- **Suggested fix:** Scope resume to the active project or only show "Resume setup" when the active project has incomplete setup; otherwise open the project chooser. Clear setup progress after dashboard finish.

---

## Discrepancies — README / API / CHANGELOG vs observed product

| Claim / source | What the product actually did | Evidence |
|---|---|---|
| `API.md`: "Project dashboards and saved definitions are not exposed through embed grants, schedules, or alerts." (`API.md` lines 103–105; report delivery legacy-only around 584–589) | UI pickers offered project dashboards/queries in Schedules, Alerts, and Embeds; create/manage then failed with 403 or 404 (F07–F09). | `screenshots/46`, `49`, `56`, `70`–`72`; `state/final-checks.json` |
| `API.md`: published view "grants no source access, SQL, raw drill-through, export or delivery privileges." | Project viewer saw PNG/SVG/CSV controls and downloaded CSV files from the published dashboard (F11). | `screenshots/44`, `67`; `state/quinn-exports.json` |
| `README.md` quick start (`./dev.sh`, Vite) + Embedding SDK section + "runnable sample host" | Dev signed embed link loaded the normal app login screen inside the iframe and failed. Embed only rendered after building and serving through `docker/nginx.conf`-style Nginx (F10). | `screenshots/64` vs `66`; `frontend/vite.config.js`; `docker/nginx.conf` |
| UI copy: "Share or publish it when you are ready for others to view it"; dashboard list "Private until shared or scheduled." | No Share/Publish button on the dashboard; publication buried in Administration → Project access; list stayed "Private draft" after publication; scheduling project dashboards fails (F07, F12). | `screenshots/30`, `41`, `68`; `state/final-checks.json` |
| `API.md` publication edit rule: dashboard edits are rejected while publication exists until paths are withdrawn. | History modal allows clicking **Save version** on a published dashboard, then silently returns 403 with only an inline statement and no route to withdraw (F13). | `screenshots/57b`; `events.ndjson` |
| `README.md` feature list: "Scheduled reports — cron-based email delivery" and "Threshold alerts — monitor a saved query revision..." | Both navigation entries lead to forms that cannot create anything in the normal project workflow; only legacy resources are permitted, but UI does not disclose this (F07–F08). Also no query revision UI was discoverable even though `/api/queries/history` and alert revision checks are documented. | `API.md` lines 175–180; UI screenshots |
| `CHANGELOG.md` 0.1.0: project sharing, table drafts, embedding SDK, dashboard publication checks listed as shipped. | Features exist, but default table drafts alter data without disclosure (F03), publication state isn't surfaced (F12), and project resources are dead ends in delivery/embed channels (F07–F09). | Findings above |
| `README.md` local dev setup | `dev.sh` banner printed hard-coded default ports (`localhost:3000`, `5432`, `5433`, `5173`) even when the stack was run on overridden ports. This is dev tooling, not a product data defect, but it made troubleshooting the port collision harder. | `/tmp/litabase-ux-dev.log`; local worktree config |

---

## Improvement plan

### Now (before showing this to a new analyst or customer)

| Priority | Action | Findings | Effort | User impact |
|---|---|---|---|---|
| 1 | Remove the silent `status='completed'` default from table drafts and add a visible filter-state model on saved dashboards. Review existing generated dashboards for the hidden filter. | F03 | S–M | Prevents wrong totals and omitted rows on the default path. |
| 2 | Fix PostgreSQL `date` handling end-to-end (keep DATE as `YYYY-MM-DD`; stop UTC-shifting in preview, draft ranges, and MCP). Add non-UTC timezone tests. | F04 | S | Restores trust in dates, ranges, and trend buckets. |
| 3 | Hide/disable project resources in Schedules, Alerts, and Embeds — or implement project support — with clear inline explanations and no forms that end in 403/404. | F07–F09 | S–M | Removes three dead ends in the primary project workflow. |
| 4 | Fix legacy Connections save: auto-grant creator or route to project setup; validate on save; reject write logins with a specific message. | F02 | S–M | Makes the obvious connection path usable and prevents false "saved" outcomes. |
| 5 | Replace generic database errors with safe, specific messages in setup, SQL editor, and cards. | F01, F05 | M | Lets a first-time user fix TLS, auth, SQL, or outage issues without guessing. |
| 6 | Enforce the published-view "no export" contract in UI and server; add regression test. | F11 | S–M | Restores the documented permission boundary. |
| 7 | Surface publication state and Share/Publish actions on the dashboard and list; fix stale "Private draft" copy. | F12 | S | Makes sharing discoverable and status trustworthy. |
| 8 | Make explicit Refresh bypass cache or clearly label cached success/staleness; add source-outage banner. | F06 | S | Prevents false confidence during outages. |
| 9 | Disable **Save version** with a working link when publication blocks it, or allow immutable snapshots while published; remove literal `null`. | F13 | S | Eliminates a silent 403 and confusing copy in version history. |
| 10 | Group/label generated dashboard queries in Saved Queries or hide them from the main query list. | F14 | S | Keeps the analyst's saved-query workspace clean and avoids accidental deletion. |

### Within a month

| Action | Findings | Effort | User impact |
|---|---|---|---|
| Unify the access model so project-owned dashboards/queries work through schedules, alerts, and embeds (or remove/park legacy-only controls with an explicit migration path). This is the main architectural decision behind F07–F09. | F07–F09 | L | Makes the project-first navigation honest and unlocks the product's advertised delivery/embed features for project data. |
| Rework publishing/sharing workflow: review, status, direct viewer grants, and publication withdrawal all accessible from the dashboard; remove split between project publication and "shares" wording. | F12, F13 | M | Cuts admin-menu archaeology and mismatched vocabulary. |
| Make embed route parity between dev (`./dev.sh`) and production Nginx; add automated smoke test for `/embed/` shell and frame policy; document `EMBED_ALLOWED_ORIGINS` setup for local sample. | F10 | M | Developers can verify the embed SDK without manually assembling Nginx. |
| Fix project setup resume/scope handling and clear completed setup progress; add navigation test for "Existing dashboards" scope. | F15 | S | Removes a surprising jump into another project's tables. |
| Introduce error taxonomy and mapping for all connectors (Postgres/MySQL/SQLite/ClickHouse): auth, TLS, DNS/connect, timeout, SQL syntax/relation, permission. Show sanitized details only where safe. | F01, F05 | M | Faster remediation, fewer support tickets. |
| Add data-correctness regression suite with a seeded mixed-status/null/date-edge table verifying all-row totals, date rendering, row counts, and MCP suggestions. | F03, F04 | M | Prevents silent data regressions in future releases. |
| Cache and refresh semantics: define when cached results are allowed, expose cache indicators, add stale-result handling during source failure, and test recovery. | F06 | S–M | Reliable behavior during outages. |

### Later

| Action | Findings | Effort | User impact |
|---|---|---|---|
| Retire or explicitly separate legacy dashboards/connections vs project-first IA. Add migration guidance when legacy-only features require "Existing dashboards" scope. | F02, F07–F09, F12 | L | Removes the current split-brain model where the same button means different things by hidden scope. |
| End-to-end UX validation for the entire 13-step first-run journey on a clean machine and alternate timezone, including phone/dark checks and first-run scripted smoke. | All | M–L | Keeps onboarding and cross-feature handoffs from regressing. |
| True data-export permission model (if exports are desired for viewers/embeds, expose it as an explicit grant in publication review; otherwise remove across all read-only surfaces). | F11 | M–L | Clear, auditable sharing capabilities. |
| Complete the upgrade/recovery runbook test from `UPGRADING.md`, including interrupted migration, backup/restore, and source outage during scheduled jobs. | Untested | M | Reduces operational risk before production adoption. |

---

## Top ten quick wins

1. **Delete the automatic completed-status filter in table drafts** (F03) — one backend default + regression test; highest data-trust payoff.
2. **Fix DATE serialization/display** (F04) — keep date-only values as strings; removes off-by-one-day errors everywhere.
3. **Filter legacy-only pickers in Schedules, Alerts, and Embeds** (F07–F09) — remove project dashboards/queries from those lists; show one clear legacy-only note. Eliminates three 403/404 dead ends immediately.
4. **Auto-grant or route connection creation through project setup, and validate on save** (F02) — turns the main Connections page from a trap into a working flow.
5. **Replace generic database errors with categorized safe messages** (F01, F05) — especially "server does not support TLS" vs "bad credentials" vs "missing table".
6. **Turn off export controls for published/embed viewer views and enforce server-side** (F11) — align UI with the existing permission contract.
7. **Add publication status + Share/Publish link to dashboard header/list and fix "Private draft" copy** (F12) — mostly copy and wiring; makes sharing obvious.
8. **Make manual Refresh bypass the 10-second cache or label cached results** (F06) — small backend flag, prevents misleading success while a source is down.
9. **Disable History save with a direct link to withdraw publication (or allow snapshots), and remove literal `null`** (F13) — one UI guard + link.
10. **Hide/group auto-generated dashboard card queries in Saved Queries** (F14) — cleaner workspace, prevents accidental deletion of dashboard internals.

---

## Minor notes not raised as separate findings

- **Mobile layout:** Across 12 routes at 390×844 there was no document-level horizontal overflow (`state/mobile-audit.json`), which contradicts the earlier broader phone-breakage concern for these pages. The dashboard breadcrumb still truncates the active page label to `Orders Ove…` inside its focus outline (`screenshots/m-dashboard-phone-light.png`), and dense chart toolbars wrap to two rows; usable, but worth polishing.
- **Accessibility quick scan:** Key pages/modals showed no unnamed visible form controls or empty icon-only buttons under a basic accessible-name check (`state/a11y-quick.json`); a full screen-reader and contrast audit was not performed.
- **Dark theme:** Sampled dashboard, table preview, schedule/alert, agent, and version-history screens rendered legibly with no obvious missing surfaces at 1440×900. Phone dark shots are included in `screenshots/m-*` and milestone sets.
- **Table draft data:** `Monthly trend` returning 4 groups (including one null-date row) matched direct SQL; only the date-label shift and the completed-only filter are reported as bugs.
- **`Project setup` naming:** Even outside F15, the header **+ New project** and sidebar **Project setup** are two adjacent entry points whose behavior overlaps confusingly after onboarding.

---

## Untested items

- **SMTP/email delivery:** No SMTP server was configured; actual scheduled email delivery, HTML/CSV attachments, alert emails, and report cron execution were not tested. Schedules/alerts were only exercised up to their UI/API creation failure for project resources; the legacy-only creation path beyond a text-card legacy dashboard was not fully exercised.
- **Legacy report delivery with data widgets / export of legacy dashboards:** Only a text-widget legacy dashboard was created to test embed and version history; legacy data widgets and delivery grants were not tested end to end.
- **Direct dashboard grants to viewers:** Project publication was tested; direct guest sharing via Members → Access and the shared-dashboard viewer flow were not fully executed (the UI path was observed).
- **Other connectors:** MySQL, SQLite, ClickHouse, and TLS-enabled PostgreSQL were not connected; write-capable credential rejection was not verified through a working Test path because legacy Test returned 403 (F02).
- **Upgrade/migration:** `UPGRADING.md` steps, pre-upgrade backup, interrupted-migration recovery, and versioned release bundle behavior were not exercised. This was a fresh stack on `main`.
- **MCP client integration:** `/api/mcp` was called directly with JSON-RPC; no third-party MCP client UI, "open suggested card in draft editor" handoff, token expiry, or revocation-after-use was tested. Token scoping and tool rejection were verified.
- **Embed lifecycle edge cases:** Token expiration while embedded, revocation after initial load, origin rejection matrix, and embed of data-backed legacy dashboards were not tested (text-only embed was verified under Nginx; project dashboard embed was rejected).
- **Large data / performance:** Only 12 orders / 5 tables. Query timeouts, response-size bounds, large table scan limits, pagination beyond the first page, and concurrency/rate limits were not tested.
- **Other chart types and interactions:** Of ~26 chart types listed, only metric, line, bar, table, and text cards were exercised; PNG/SVG rendering, tooltips, drill-through, data-filter apply/clear with mixed columns, and chart fullscreen/download quality were not validated.
- **Auth/account edge cases:** Password reset, session expiry, invitation expiry/reuse, suspended-user/login, role changes clearing grants, and logout all devices were not tested.
- **Mobile interactions / focus:** Phone screenshots and overflow checks were taken, but touch targets, drawer focus trapping, virtual keyboard, and modal scrolling on 390px were not manually exercised.
- **Screen reader and full WCAG audit, browser matrix, Safari/Firefox, and production-hardening headers/CSP behavior** were out of scope for this journey.
