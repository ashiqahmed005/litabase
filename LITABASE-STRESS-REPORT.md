# Litabase End-to-End Stress Test Report

**Tested revision:** `0e074f2` (`feat/clickhouse-demo-dataset`)
**Date:** 2026-12-26
**Scope:** API contract, data correctness, projects/dashboards/widgets, sharing and permissions, abuse limits, and browser rendering (desktop + phone, light + dark).
**Environment:** Local disposable stack — backend `http://127.0.0.1:3000`, frontend `http://127.0.0.1:5173`, throwaway PostgreSQL metadata DB, throwaway PostgreSQL `stress` source DB with a restricted read-only login, and a synthetic SQLite file. All data and credentials were synthetic; credentials, JWTs, bootstrap tokens, encryption keys, and SMTP settings are omitted from this report.
**Application code changes:** None. This was a read-only QA exercise.

---

## Executive summary

- **233 harness checks: 221 passed, 12 failed, 0 aborts.** Of the 12 failed checks, 4 were genuine product-contract failures and the rest were harness assumptions that did not reproduce on targeted follow-up. Browser QA added 3 UI/accessibility defects.
- **Bugs found:** 0 blockers, 3 major, 5 minor (listed in Section 2). Details are in the report below.
- The security-sensitive paths held up well: read-only source enforcement rejected write-capable PostgreSQL and SQLite logins, project membership/publication/direct-grant changes took effect immediately, project dashboards were excluded from delivery/embed grants, invalid/stale/concurrent edits returned safe 4xx responses, huge results were capped, and HTML/script payloads stayed inert in the browser.
- The two most consequential defects are the **project dashboard widget revision endpoint returning an empty list and rejecting publish (409)**, and the **phone-width layout collapse of small widget cards to 70–274 px with 48 px charts**.

---

## 1. Pass/fail results

### 1.1 By step

| Step | Harness checks | Verdict | Key evidence / notes |
|---|---|---|---|
| 1 — Accounts | 14 / 14 pass | **PASS** | Bootstrap admin registered; invitations issued and accepted for `editor1@example.com`, `editor2@example.com`, `viewer1@example.com`, `viewer2@example.com`; login and `/auth/me` succeeded for all five users. |
| 2 — Ugly synthetic source | 7 / 7 expected-value checks pass | **PASS** | PostgreSQL fixture seeded with 200k `Order Items` rows, 10k `Customers`, 2k `Products`, 5k `Events`, 1M `Big 1M`, wide 86-column table, empty and one-row tables, long text, JSON, a view, a no-PK table, and 5,200 catalog tables; SQLite fixture seeded with 5,000 rows. All 7 recorded expected aggregates matched exactly (`200000`, `90500000`, `100000`, `10000`, `11764`, `1000000`, `61`). |
| 3 — Connect & browse | 39 / 40 pass | **FAIL (minor)** | Paged table listing visited all 52 pages / 5,200 unique catalog tables with no short pages; search, hide-list, previews, bound parameters, read-only refusal, and error handling passed. **Bug #4:** the legacy unpaged `GET /connections/:id/tables` silently returned only 5,000 entries and omitted `public.select`. |
| 4 — Projects & dashboards | 39 / 39 pass | **PASS** | Created Sales, Ops, and Messy sandbox; linked source and granted it to editor1/admin; added editor1 as author and viewer1 as reader; created 12 dashboards (4/project: 2 via table-draft, 2 manual). Table-draft inspect/preview/save, idempotency reuse/409 on changed content, and concurrent duplicate key handling passed. |
| 5 — Widgets | 34 / 42 pass | **FAIL (major)** | 420 canonical widgets created across 12 dashboards (34–39 widgets each, ≥5 each of table/bar/line/pie/scatter/metric/text); all 25 currently documented chart types accepted; reorder/resize/update/delete and reruns passed; legacy query-revision pinning passed. **Bug #1:** documented `currency`/`currency_compact`/`percent`/`date` formats rejected with 400 for bar and metric cards. **Bug #2:** project widget revision list returns `[]` and publish returns 409. Five other failed assertions were harness mismatches or wrong-state probes; triage is in Section 6. |
| 6 — Sharing & permissions | 68 / 70 pass | **PASS** (behavior) | Project membership/publication, direct dashboard grants, publication withdrawal, membership removal, source unlink, legacy schedule/alert, embed create/open/run/revoke, and project exclusion all behaved as documented. The 2 failed harness assertions reflected documented behavior (see Section 4 and Section 6). **Doc observation (Bug #8):** API.md's project permission matrix contradicts its own delivery-exclusion text. |
| 7 — Abuse & limits | 19 / 20 pass | **PASS** (safety) | 50/50 parallel dashboard loads succeeded; 1M-row query capped at 5,000 rows; 8 MB result cap triggered; 10M-row cross join safely aggregated; 2 MB body rejected; 150k SQL rejected; invalid UUIDs 400/404; XSS titles inert; duplicate idempotency and stale/concurrent edits returned 200/409 correctly; backend remained healthy. The 60 s query returned a safe **504 `Query timed out` at 30,056 ms** instead of hanging. |
| 8 — Browser pass | See 1.3 | **FAIL (major + minor)** | Desktop, keyboard, data-table alternatives, empty/one-row/capped tables, metrics, XSS safety, and console cleanliness passed. **Bug #3:** phone-width `sm` cards collapse. **Bug #5:** 120-category pie legend clips 85 labels. **Bug #6/#7:** unnamed table widgets and an undersized phone breadcrumb target. |

### 1.2 By chart type

All 25 chart types accepted by the current API were created successfully through the API (gallery dashboard of 25 widgets, zero rejections). The seven types called out in the task were also exercised for edge cases and, where applicable, in the browser. The remaining 18 were **API-acceptance tested only**, not deeply rendered or screen-reader tested.

| Chart type | API coverage | Browser / edge coverage | Verdict |
|---|---|---|---|
| `table` | Created on every dashboard; 120-category, empty, one-row, 10k-capped, long-text, wide-table, long-title | Rendered; empty/one-row/capped states correct; page/total text correct; no table accessible name (Bug #6) | **PASS with minor a11y defect** |
| `bar` | Created; 120 categories, negatives, null categories, 200-char labels, time gaps, duplicate series names | Rendered desktop + phone; data-table alternative toggles and shows 10 rows | **FAIL (Bug #1: documented currency format rejected)** |
| `line` | Created; time gaps, one point, 200-char labels | Rendered; data-table alternative shows 8 rows | **PASS** |
| `pie` | Created; 120 categories + null, one slice, time gaps | Rendered; data-table alternative shows 10 rows; 121-row accessible table exists; legend clipped on canvas (Bug #5) | **PASS with minor UX defect** |
| `scatter` | Created; 1,000 rows, one point | Rendered; data-table alternative shows 10 rows | **PASS** |
| `metric` | Created; regular, zero, null, huge (`1e15`) | Rendered: `90,500,000.00 USD`, `0`, `The metric value is missing.`, compact `1000T`; group `aria-label` present except missing-value state | **FAIL (Bug #1: documented currency format rejected)** |
| `text` | Created; 10,000-char card; script/HTML payload; text+`query_id` rejected 400 | Rendered; 10k card and script payload displayed as text | **PASS** |
| `area`, `area_stacked`, `area_percent_stacked` | Accepted (3/3) | API gallery only | **PASS (API acceptance only)** |
| `bar_grouped`, `bar_stacked`, `bar_horizontal`, `combo` | Accepted (4/4) | API gallery only | **PASS (API acceptance only)** |
| `histogram`, `waterfall`, `bubble`, `radar` | Accepted (4/4) | API gallery only | **PASS (API acceptance only)** |
| `heatmap`, `cohort_heatmap`, `funnel`, `treemap` | Accepted (4/4) | API gallery only | **PASS (API acceptance only)** |
| `sankey`, `boxplot`, `gauge` | Accepted (3/3) | API gallery only | **PASS (API acceptance only)** |

### 1.3 Step 8 browser sub-checks

| Browser check | Result | Evidence |
|---|---|---|
| Desktop 1440×900, light + dark | **PASS** | Page-level horizontal overflow `0`; card widths `[566, 371, 1152]`; 0 toolbar overflows; 1 long 120-character title ellipsized with `title` attribute present; light/dark measurements identical; 0 console errors, 0 page errors, 0 dialogs. |
| Phone 390×844, light + dark | **FAIL (major)** | Page overflow is `0`, but 11 `sm` cards compute widths of **70 px or 274 px**; tracks become `0px 0px 0px 0px 0px 0px 34px…`; 7 titles have `clientWidth: 0`; 3 toolbars overflow (`scrollWidth 75 > clientWidth 48`); chart canvas height collapses to **48 px**. Screenshot: `/tmp/litabase-stress/screenshots/phone-collapsed-sm-cards.png` (also `phone-light-top.png`, `phone-dark-top.png`). |
| 100-item pie legend | **FAIL (minor)** | `Pie — 120 categories + null`: canvas 540×569; all 120 legend labels are generated by Chart.js `fillText` at y = 302…1222 in 23 px rows; **85 of 120 labels are drawn outside the 569 px canvas and clipped**. No scroll, fade, or “more” indicator. Full data is available via table view (121 rows). Screenshots: `/tmp/litabase-stress/screenshots/desktop-pie-120.png`, `phone-pie-120.png`. |
| Long labels / overflow | **PASS (with phone bug)** | `Bar — time gaps, 200-char labels` and long line labels render on desktop; screenshots `desktop-long-labels-bar.png`, `desktop-long-labels-line.png`, `phone-long-labels-bar.png`. |
| Keyboard navigation | **PASS** | 18 Tab stops with visible focus (`outline-style: solid`, 2 px — except the project switcher, which shows a 3 px focus ring via box-shadow); widget menu supports ArrowDown/Up/Home/End/Escape with focus restore; resize handle exposes `role=button` and keyboard resizing; chart zoom `+`/reset updates a status region; sortable table headers expose `role=button`, `tabIndex=0`, `aria-sort` toggling `none → ascending → descending`; table filter works. |
| Screen-reader labels | **PARTIAL / FAIL (minor)** | Chart canvases expose `role="img"` with a descriptive label (e.g. bar/line/pie/scatter: `"{Type} chart showing {subject} with {n} data points. A data table is available below."`); toolbar label `Chart tools for {title}`; metric groups have labels for 4/5 cards; the missing-value metric uses `role=status` with no `aria-label`. Table widgets and data-alternative tables have **no accessible name or `<caption>`** (Bug #6). |
| Data-table alternative | **PASS** | For bar, line, pie, scatter: first toggle sets `aria-pressed=true`, button text becomes `Chart view`, `<details>` opens, alt rows render (10/8/10/10), chart host gets `display:none`; toggling off restores. |
| Empty / one-row / capped tables | **PASS** | Empty: `No rows returned`; one row: `Showing 1-1 of 1 rows`, `Page 1/1`; capped: `Showing 1-25 of 5000 rows`, `Page 1/200`, footer `Result capped at 5,000 rows`; 121 categories: `Showing 1-25 of 121 rows`, `Page 1/5`. |
| XSS safety | **PASS** | `dialogFired:false`; injected child elements `0`; `<script>alert(1)</script>` and `<img … onerror…>` payloads displayed literally as text; 0 script tags in widgets; 0 dialogs. Screenshots: `desktop-text-script.png`, `phone-text-script.png`, `desktop-text-10k-view.png`. |
| Console / runtime errors | **PASS** | `console: []`, `pageErrors: []`, `dialogs: []` across all four scenarios. |

---

## 2. Bugs

### Bug #1 — Major: Documented chart/number formats are rejected for bar and metric widgets

- **Severity:** Major (contract mismatch; blocks currency/percent/date formatting).
- **Exact request 1** (bar):
  ```http
  POST /api/dashboards/<dashboard-id>/widgets
  Authorization: Bearer <redacted>
  Content-Type: application/json

  {
    "query_id": "<query-id>",
    "title": "Revenue by category (USD)",
    "chart_type": "bar",
    "chart_config": {
      "x_column": "category",
      "y_column": "revenue",
      "number_format": "currency",
      "currency_code": "USD"
    },
    "position": { "size": "md" }
  }
  ```
  **Actual:** HTTP `400` — `{"error":"number_format must be number or compact"}`
- **Exact request 2** (metric):
  ```json
  {
    "query_id": "<query-id>",
    "title": "Revenue (USD)",
    "chart_type": "metric",
    "chart_config": {
      "y_column": "revenue",
      "unit": "USD",
      "number_format": "currency"
    },
    "position": { "size": "sm" }
  }
  ```
  **Actual:** HTTP `400` — `{"error":"\"chart_config.number_format\" must be one of [number, compact]"}`
- **Expected:** HTTP `201`, as documented in `API.md:381–394`: chart and metric cards accept `number_format` values `number`, `compact`, `currency`, `currency_compact`, `percent`, or `date`, plus `currency_code` (ISO 4217).
- **Actual:** Backend validation accepts only `number` or `compact`. The frontend format selector also exposes six options, while `formatMetricDisplay` only handles `number`/`compact`, so accepting these values later would need a matching formatter change.
- **Impact:** Users cannot create or update cards using the documented currency/percent/date formats; the API and UI disagree. Other chart creation, rendering, and edge cases still work.

### Bug #2 — Major: Project dashboard widget revision history and publish endpoints fail

- **Severity:** Major (revision review/publish workflow is unusable for project dashboards; only legacy dashboards work).
- **Setup / repro:**
  1. Create a project-scoped query (`SELECT 1 AS value LIMIT 1000`), add a metric widget (`f3c7dd14-a732-491b-9675-bbed7d40d2e5`) to project dashboard `b9b93e3e-b4c1-446c-bebc-6f02bcc880b1`, publish it, and note pinned `revision_id` `097a3e1b-c53b-47d1-b10f-a863c36e08e7`.
  2. Update the saved query to `SELECT 2 AS value LIMIT 1000` (second revision `d27e7065-a15f-4a1f-b912-1b498a73b642` exists in the metadata DB).
  3. As admin, read history:
     ```http
     GET /api/dashboards/b9b93e3e-b4c1-446c-bebc-6f02bcc880b1/widgets/f3c7dd14-a732-491b-9675-bbed7d40d2e5/revisions
     Authorization: Bearer <redacted>
     ```
     **Actual:** HTTP `200`, body `[]`. The database contains two revisions for this query.
  4. As admin, publish the newer revision:
     ```http
     PUT /api/dashboards/b9b93e3e-b4c1-446c-bebc-6f02bcc880b1/widgets/f3c7dd14-a732-491b-9675-bbed7d40d2e5/revisions
     Authorization: Bearer <redacted>
     Content-Type: application/json

     {
       "revision": "d27e7065-a15f-4a1f-b912-1b498a73b642",
       "expected": "097a3e1b-c53b-47d1-b10f-a863c36e08e7"
     }
     ```
     **Actual:** HTTP `409` — `{"error":"Widget or revision changed. Review it again."}`
- **Expected:** `GET` returns both available query revisions; `PUT` returns `200` and updates the widget to revision 2 so readers see value `2`. `API.md:364–365` documents both routes for admin without a legacy-only restriction.
- **Actual:** `GET` returns an empty array and `PUT` cannot find the widget/revision pair for a project dashboard.
- **Related behavior that did work:** The pinned-result behavior itself is correct — after the query edit, editor1 running the published project widget still received `[[1]]`. The failure is isolated to revision listing and publication, not to result pinning.
- **Legacy control:** Running the same sequence on a legacy (non-project) dashboard returned the full revision list (revision 2 unpublished, revision 1 pinned) and the publish `PUT` returned `200`, after which the widget returned `2`.
- **Likely root cause (report only, not fixed):** `publicationRepository.js` `history()` and `publish()` join `dashboards d ... AND d.project_id IS NULL`, which restricts these endpoints to legacy dashboards.

### Bug #3 — Major: Phone layout collapses small widget cards and charts

- **Severity:** Major (readability/usability failure at phone width, both themes).
- **Exact clicks / viewport:**
  1. Open Chromium at `390×844`.
  2. Log in as a viewer/editor and open the published Sales dashboard deep link (`#/dashboards/d8a21368-0751-47f4-bbfe-47ad1ed713ae?project=<project-id>`).
  3. Wait for the 35 widgets to finish loading; repeat in light and dark theme.
- **Expected:** At ≤760 px the grid is one column and every card spans the full content width (~358 px), with readable titles, toolbars, and charts.
- **Actual:** 11 `data-size="sm"` cards compute to **70 px** or **274 px** widths. Measured computed grid template: `0px 0px 0px 0px 0px 0px 34px 34px 34px 34px 34px 34px`. Affected cards include empty table, one-row table, `Line — one point`, `Pie — time gaps`, `Pie — one slice`, `Scatter — one point`, and all five metric cards. Seven titles have `clientWidth: 0` (clipped to nothing), 3 toolbars overflow (`Line — one point`, `Pie — time gaps`, `Scatter — one point`), and chart canvases collapse to 48 px tall.
- **Evidence:** Screenshot `/tmp/litabase-stress/screenshots/phone-collapsed-sm-cards.png`; numeric DOM measurements in `/tmp/litabase-stress/browser-results.json` (`phone-light` / `phone-dark`: `cardWidths: [358, 70, 274]`, `cardColumnStarts: 2`, `clippedTitleCount: 7`, `toolbarsOverflow: 3`).
- **Cause (report only):** CSS specificity collision in `frontend/css/style.css`. The `@media (max-width: 1200px)` rule at lines 566–572 uses `.widgets-grid:not([data-density]) .widget-card[data-size="sm"]` (specificity 0,3,0) with `grid-column: span 6 !important`. The `@media (max-width: 760px)` override at lines 598–603 uses `.widgets-grid .widget-card` (specificity 0,2,0) with `grid-column: 1 / -1 !important`. The higher-specificity span-6 rule wins after the grid has already collapsed to a single column, forcing implicit 0 px/34 px tracks. Page-level `scrollWidth - clientWidth` remains 0, so this is an internal collapse rather than page overflow.
- **Note:** Medium/large cards are full-width and readable; the defect is confined to small cards.

### Bug #4 — Minor: Legacy unpaged table listing silently truncates at 5,000 and omits `select`

- **Severity:** Minor (silent data omission for large catalogs; paged route is complete).
- **Exact request:**
  ```http
  GET /api/connections/77149f5b-31ac-4f79-897e-ab01cbea9d55/tables
  Authorization: Bearer <redacted>
  ```
- **Expected:** The documented list returns all visible source tables, including the messy quoted/reserved-word table `public.select`, or advertises truncation/paging metadata. `API.md:164` documents the route and the bounded `search`/`limit`/`offset` form.
- **Actual:** HTTP `200` with `tables.length = 5000`, while the source has 5,213 public tables/views. `public.select` is absent from the response. The payload contains no total, `hasMore`, or truncation indicator. The paged form `GET .../tables?search=select&limit=50` returns `public.select`, preview of that table returns 10 rows, and `SELECT count(*)` returns 10. Paged catalog traversal returns all 5,200 `catalog_page_*` entries across 52 pages with 0 short pages.
- **Impact:** Clients using the unpaged call can miss tables in catalogs over 5,000 entries with no error or warning. Each paged request also scans at most 5,000 raw source entries before filtering/paging.

### Bug #5 — Minor: Pie legend clips 85 of 120 labels with no overflow indicator

- **Severity:** Minor (chart readability/accessibility; full data table remains available).
- **Exact repro:** Log in, open the Sales dashboard, locate `Pie — 120 categories + null` (query returns 120 categories plus a null bucket). Inspect the chart at 1440×900 and 390×844.
- **Expected:** All legend entries are discoverable, or the legend is bounded with a scrollbar, pagination, fade/“+N more” indicator, or top-N + Other grouping.
- **Actual:** Chart.js generates and draws all 120 legend labels on the canvas in 23 px rows at y = 302…1222. The canvas is 540×569, so **85 labels are drawn outside the canvas and clipped**. Only about 45 entries are visible on desktop and fewer in the two-column phone legend; there is no scroll or overflow hint. The data-table alternative still exposes all 121 rows. Screenshots: `/tmp/litabase-stress/screenshots/desktop-pie-120.png`, `/tmp/litabase-stress/screenshots/phone-pie-120.png`.
- **Cause (report only):** `frontend/js/charts/charts.js` `_pieBuilder` maps every label in `chart.data.labels` through `generateLabels` with no max/scroll handling; `_legendOptions` does not cap entries.

### Bug #6 — Minor: Table widgets and chart data-alternative tables lack accessible names/captions

- **Severity:** Minor (screen-reader navigation gap; other chart accessible names exist).
- **Exact repro:** Open the Sales dashboard and inspect the four table-widget states (empty, one row, capped, 121-category) and the data-table alternative for bar/line/pie/scatter.
- **Expected:** Each table exposes an accessible name, e.g. `<caption>` or `aria-label` derived from the widget title.
- **Actual:** `hasCaption: false` and `tableAriaLabel: null` for all tested tables, including chart data-alternative `<details>` tables. Chart canvases do have `role="img"` and a generic descriptive label, but the label is not tied to the widget title.
- **Impact:** Screen-reader users hear an unnamed table with no context identifying which widget it belongs to.

### Bug #7 — Minor: Phone breadcrumb touch target is 73×16 px

- **Severity:** Minor (touch target size).
- **Exact repro:** Open any dashboard at `390×844` and measure the `Dashboards` back/breadcrumb button (`.panel-bc-link.back-btn`).
- **Expected:** Interactive touch target at least 24×24 px (44×44 px recommended).
- **Actual:** 73×16 px. Other tested phone controls are adequate: sidebar toggle 40×40, theme toggle 40×40, Apply filter 87×28. The closed sidebar correctly sits offscreen at `left: -280` / `right: 0`.

### Bug #8 — Minor: API.md project permission matrix contradicts project delivery exclusion

- **Severity:** Minor (documentation contract mismatch).
- **Where:** `API.md:566–570` says “Report delivery grants apply only to legacy dashboards; project dashboards cannot use report delivery.” The permissions table row at `API.md:587` lists “Schedule delivery” for a project author with “Own dashboard, delivery grant and all pinned sources.”
- **Observed runtime:** Project dashboard schedule creation returned `403`, delivery grant on a project dashboard returned `400`, and project dashboard embed grant returned `404` — matching the prose and contradicting a plain reading of the matrix row.
- **Expected:** The matrix row should explicitly state legacy-only (or project delivery should be implemented); documentation and runtime should agree.

---

## 3. Performance numbers

### 3.1 Dashboard metadata loads and payload size

All 12 dashboards returned HTTP `200` in **3–5 ms** (`GET /api/dashboards/:id`), with 34–39 widgets and 38.6–47.1 KB JSON. Examples:

| Dashboard | Widgets | Metadata time | Response bytes |
|---|---:|---:|---:|
| Sales — draft A | 39 | 5 ms | 47,096 |
| Sales — draft B | 39 | 4 ms | 47,096 |
| Sales — manual A (published) | 35 | 5 ms | 43,749 |
| Sales — manual B | 35 | 4 ms | 43,758 |
| Ops — draft A | 39 | 4 ms | 47,026 |
| Ops — manual A | 35 | 4 ms | 43,694 |
| Messy sandbox — draft A | 39 | 3 ms | 40,995 |
| Messy sandbox — manual B | 35 | 3 ms | 38,594 |

### 3.2 Full browser render loads

Wall time is measured in Chromium from dashboard open through widgets settling and includes a 900 ms settle wait. Fetch counts/totals cover metadata + widget runs (`/api/queries/:id/run`).

| Scenario | Widgets | Wall time | Requests | Widget runs | Cache | Total widget-run fetch time | Slowest widget |
|---|---:|---:|---:|---:|---|---:|---|
| Desktop 1440×900, light, published Sales manual A | 35 | 1,747 ms | 34 all 200 | 30 (+4 GET metadata) | 12 MISS / 18 HIT | 1,393.7 ms | 144.5 ms (`3aad071b`, table capped query) |
| Phone 390×844, light, same dashboard | 35 | 1,699 ms | 34 all 200 | 30 | 12 MISS / 18 HIT | 1,381.4 ms | 134.2 ms (`3aad071b`) |
| Desktop 1440×900, light, Sales draft A | 39 | 1,514 ms | 38 all 200 | 34 | 5 MISS / 29 HIT | 910.7 ms | 135.7 ms (`e7faf6da`) |

Second-slowest cold widget fetches were 122.2 ms (`fbb51460`), 120.4 ms (phone `fbb51460`), and 118.8 / 109.5 ms (draft A). Warm cache hits typically took **4–29 ms**; cold misses **80–145 ms**. No 5xx responses or failed requests occurred during browser loads.

### 3.3 Individual widget timing extremes

From the 37-widget timing sample:

| Widget | Chart | Time | Rows | Cache / notes |
|---|---|---:|---:|---|
| Table — 10k requested / capped | table | 107 ms | 5,000 | MISS, `truncated: true` |
| 10k-requested Big 1M capped | table | 102 ms | 5,000 | `truncated: true`, 91,838 bytes |
| 120-character title table | table | 86 ms | 1,000 | MISS |
| Table — one row | table | 84 ms | 1 | MISS |
| Scatter 1,000 rows | scatter | 83 ms | 1,000 | 31,021 bytes |
| Metric — zero / null / huge | metric | 82 ms each | 1 | MISS |
| Line — time gaps | line | 82 ms | 8 | 248 bytes |
| The 1M-row table query capped at | table | — | 5,000 | `truncated: true` |

The slowest browser-level widget request was 144.5 ms against the capped table query. No individual widget exceeded 150 ms in the tested run.

### 3.4 Limits, abuse, and memory

| Test | Observed result |
|---|---|
| 50 parallel dashboard metadata loads | 50/50 HTTP 200, wall 109 ms, min/p50/p95/max = **52 / 82 / 104 / 105 ms** |
| 60 s query | HTTP **504** after **30,056 ms**, body `Query timed out`; bounded at 30 s, no hang/crash |
| 10M-row cross join aggregate | `10,000,000` returned in **392 ms** |
| 1M-row query result | capped at **5,000 rows**, `truncated: true` |
| 8 MB result byte cap | truncated at **8,361,642 bytes**, `truncated: true` |
| Huge request body | 2 MB body rejected with 400 (name length error) in **7.5 ms** |
| 150k SQL text | rejected 400 (`max 100k`) |
| Backend memory (RSS) | 80,080 KB baseline → 92,624 KB after 50 parallel loads (+12.5 MB) → 100,944 KB after abuse suite (+20.9 MB total) |
| Backend health after abuse | healthy |

Memory growth in this single local run was bounded and no crash or restart occurred; this is not a long-soak leak assessment.

---

## 4. Permission-matrix results per user

Synthetic accounts: admin (`admin@example.com`), editor1/editor2 (`editor1@example.com`, `editor2@example.com`), viewer1/viewer2 (`viewer1@example.com`, `viewer2@example.com`).

| Action | admin | editor1 | editor2 | viewer1 | viewer2 |
|---|---|---|---|---|---|
| Installation role | admin | editor | editor | viewer | viewer |
| Project memberships (initial) | Owns Sales/Ops/Messy; all rights | Author on Sales/Ops/Messy | None | Reader on Sales/Ops/Messy | None |
| Discover joined/unshared project | All | Joined projects | No unshared projects; denied 404 | Joined projects only | Project list empty; unshared project denied |
| Open published project dashboard | Yes | Yes (author) | 404 | Yes; 404 after removal, immediate on publication withdrawal | Only direct-granted dashboard |
| Open unpublished draft | Any draft | Own draft 200; another member’s unpublished draft 404 | 404 | 404 | 404 |
| Inspect schema / table list / columns | With source grant | With source grant (`project_id`) | No | **403** | No |
| Query project source / ad-hoc SQL | With source grant | With source grant | No | **403** | **403** |
| Use connection outside project without legacy grant | n/a | Denied (project grant implies no installation grant) | Denied | Denied | Denied |
| List/read project saved queries | Yes | Yes | Denied by ID | **403** | Denied |
| Run saved query | Yes | Yes | Denied | Allowed with `widget_id` on a published widget; allowed without `widget_id` when a published Sales widget exists (`API.md:181`); unpublished widget query denied; 404 after removal | Denied |
| Edit own draft / edit admin draft | Any draft | Own draft 200; admin draft edit denied | Denied | Denied | Denied |
| Manage members / source grants / publish | Yes | **403** denied | Denied | **403** denied | Denied |
| Remove membership | Immediate | Immediate (Ops removal closed project + source access) | n/a | Immediate (Sales removal closed project, publication, widget access; project list updated) | n/a |
| Direct dashboard grant | Can grant | Cannot grant | Cannot grant | n/a | Works; project discovery remains empty; **survives publication withdrawal**; revoking grant closes access immediately |
| Unlink project source | Admin action; stops author and admin execution immediately | Blocked after unlink | n/a | n/a | n/a |
| Legacy schedule / alert | Legacy schedule 201; run 200 queued; legacy alert 201 | Not separately needed for matrix | n/a | Denied | Denied |
| Project dashboard schedule | **403** rejected | Denied | Denied | Denied | Denied |
| Delivery grant on project dashboard | **400** rejected | Denied | Denied | Denied | Denied |
| Alert on project query | **403** rejected | Denied | Denied | Denied | Denied |
| Embed on project dashboard | **404** / rejected | Denied | Denied | Denied | Denied |
| Legacy signed embed | Create 201; open payload 200; widget run 200; listing hides token; revoke 204; subsequent open/run **401**; bad origin **400** rejected | n/a | n/a | n/a | n/a |
| Stale publication snapshot | **409** | — | — | — | — |

**Notes / matches to API.md:**
- The API.md project contract (lines 562–599) matched runtime behavior for isolation, source grants, membership removal, and publication withdrawal.
- **Documentation mismatch (Bug #8):** the prose says project dashboards cannot use report delivery (`API.md:566–570`), and runtime enforces that, but the permissions row at `API.md:587` can be read as allowing project-author delivery.
- Viewer SQL restriction: viewer1 receives **403** for ad-hoc SQL, schema, table listing, connection listing, and query listing. `API.md:181` explicitly allows a viewer to run an authorized saved query when a published dashboard widget references it; the harness’s “denied without widget_id” assertion was therefore incorrect, and the observed `200` was expected under that contract. Viewer1’s unpublished-widget call and post-removal calls returned 404.
- Editor1 opening the published Sales dashboard was expected (project author); a targeted probe against unpublished Sales manual B returned `404`, confirming editor1 cannot read another member’s unpublished project draft.

---

## 5. Top 10 recommended fixes (priority order)

1. **Fix project widget revision history/publish (Bug #2, Major).** Make `history()` and `publish()` in the publication repository apply the `d.project_id IS NULL` restriction only to legacy-specific behavior, not to project dashboards; verify `GET /widgets/:widgetId/revisions` lists all query revisions and `PUT` returns 200 and updates the pinned result. Add regression tests for both project and legacy scopes.
2. **Fix phone card grid specificity (Bug #3, Major).** Ensure the ≤760 px single-column rule wins for all card sizes (`sm` included), e.g. by matching/exceeding the specificity of the ≤1200 px `!important` rule or restructuring the breakpoint rules. Add Playwright checks at 390 px for card width ≥ container width and chart canvas height > 48 px.
3. **Implement documented `number_format` values and `currency_code` end to end (Bug #1, Major), or narrow the docs/UI.** Update backend validation to accept `number`, `compact`, `currency`, `currency_compact`, `percent`, and `date` for chart and metric cards, and update frontend `formatMetricDisplay`/chart formatters so every option renders visibly. Add contract tests for all six values.
4. **Make high-cardinality legends usable (Bug #5, Minor).** Cap pie/bar legend entries (e.g. top N + Other) and/or add a scrollable/expandable legend with a clear “+N more” indicator, while preserving the full data-table alternative and its accessible name.
5. **Make table discovery complete and transparent (Bug #4, Minor).** Either return the full visible table list or include explicit `truncated`, `total`, and `nextOffset` metadata on the unpaged route, and ensure reserved-word/Unicode tables such as `public.select` cannot be silently dropped. Raise or optimize the 5,000 raw-entry scan cap for paged search on 5,000+ table catalogs.
6. **Give every data table an accessible name (Bug #6, Minor).** Add `<caption>` or `aria-label` derived from the widget title to table widgets and chart data-alternative tables, and associate chart canvases' `aria-label` with the widget title. Ensure the missing-value metric status has an accessible label.
7. **Increase the phone breadcrumb touch target (Bug #7, Minor).** Add min-height/min-width and padding to `.panel-bc-link.back-btn` (at least 24×24 px, preferably 44×44 px) and audit other narrow-screen controls for target size.
8. **Correct the API.md project permission matrix (Bug #8, Minor).** Clarify the `Schedule delivery` row as legacy-dashboard-only (or align behavior if project delivery is intended), so the matrix agrees with `API.md:566–570` and runtime.
9. **Add focused regression coverage for the gaps found here.** At minimum: project revision list/publish; 390 px phone layout across all card sizes; 120-category pie legend clipping; `number_format=currency`/`currency_compact`/`percent`/`date` for bars and metrics; table accessible names; legacy unpaged table truncation with >5,000 tables.
10. **Expose async schedule delivery outcome.** `POST /api/schedules/:id/run` returned `200 {"success":true,"message":"Schedule queued for delivery checks"}` while SMTP was disabled and delivery could not be confirmed. Surface queued/failed delivery status and the last error in a documented read endpoint or existing schedule fields so clients do not mistake queued for delivered.

---

## 6. Harness failure triage (transparency)

The 12 failed checks in the 233-check harness were triaged as follows:

| Failed check | Classification | Follow-up evidence |
|---|---|---|
| `full table list includes messy names/view/empty/one-row/wide` | **Product bug #4** | Paged search finds `public.select`; unpaged returns 5,000 of 5,213 entries. |
| `bar card accepts documented number_format=currency + currency_code` | **Product bug #1** | HTTP 400, validation message quoted above. |
| `metric card accepts documented number_format=currency` | **Product bug #1** | HTTP 400, Joi one-of message quoted above. |
| `dashboard filter applied to compatible widget query` | Harness mismatch | Harness sent a filter to a Messy widget/query instead of the compatible Sales query; targeted probe applied `category` successfully with rowCount 1. |
| `unknown filter column skipped with partial status` | Harness mismatch | Same wrong-widget setup; targeted probe returned `filterStatus.status=partial`, skipped reason `column_not_in_result`, rowCount 121. |
| `page revision list after save` | Harness expectation mismatch | Endpoint returns documented object `{dashboard_id, draft_version, current_saved_revision, revisions}`; harness expected a bare array. Preview returned 35 placements. |
| `viewer1 saved query run without widget_id denied` | Documented behavior | `API.md:181` allows viewer run when a published widget exists; viewer1 was a Sales reader with a published Sales widget. Unpublished/outside cases returned 404. |
| `editor1 cannot open admin private draft` | Harness used wrong dashboard | Harness opened the published Sales main dashboard, which editor1 may read as author. Probe on unpublished Sales manual B returned 404. |
| `pinned widget initially returns revision 1` | Test-order artifact | Check ran after viewer1 was removed from Sales (404). Probe as editor1 confirmed the published widget returned `1`. |
| `published widget keeps old revision (still returns 1) after query edit` | Test-order artifact | Same 404 post-removal setup; editor1 probe returned `1` after editing the query to return `2`. |
| `widget revision history lists old and new revisions` | **Product bug #2** | Project history returned `[]` while two query revisions existed in DB. |
| `60s query bounded by statement timeout (no hang/crash)` | Test expectation too strict | Query was safely bounded by HTTP 504 at 30,056 ms; expected `200` in the check, but the safety property passed. |

**False-positive bug record not reported:** The harness recorded a bug titled “Published widget silently used edited query instead of pinned revision.” This was disproven: the 404 came from checking after viewer1 lost project membership, and a clean editor1 probe showed the pinned result remained `1`. It is intentionally excluded from Section 2.

---

## 7. Coverage notes and limitations

- **SMTP disabled:** Schedule creation and trigger returned 201/200 queued, but actual email delivery was not confirmed. No SMTP credentials were invented or stored.
- **Chart types:** All 25 API-supported types were accepted/created; only the seven required types (`table`, `bar`, `line`, `pie`, `scatter`, `metric`, `text`) received deeper API edge-case and browser testing. The other 18 are API-acceptance-only in this pass.
- **Databases:** PostgreSQL (primary) and SQLite were tested. MySQL and ClickHouse were not part of this run.
- **Browser:** Local Playwright Chromium only, at 1440×900 and 390×844, light and dark themes. No physical device, tablet viewport, or screen-reader software was used; keyboard and ARIA checks were DOM-driven.
- **Embeds:** Tested at API level (create/open/run/revoke/token redaction); embed iframe rendering was not browser-tested.
- **Load:** Single local backend process; the 50 parallel load is a concurrency smoke test, not a distributed soak test.
- **Evidence artifacts:** Screenshots and JSON evidence are in `/tmp/litabase-stress/` (`results.json`, `probe.json`, `browser-results.json`, `screenshots/`). All synthetic disposable services were stopped after the run.
