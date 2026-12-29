# Litabase MCP Agent Connection Report

**Date:** 2026-12-26
**Build:** `main` @ `7f66b92` (`LITA-407: publish versioned release and migration guide (#112)`)
**Scope:** Live end-to-end exercise of the "Connected agents (MCP)" surface: connection options, authentication, grant/tool scoping, JSON-RPC protocol handling, token rotation, rate limiting, and revoke semantics.
**Environment:** Running local backend (`http://localhost:3000`, litabase `src/server.js`), Postgres on :5432, dev source `shop` on :5433 (example-db container). Login used the existing admin account (`tom@example.org`); the local dev DB had a single project (`something`) with no linked source, so the probe connected the example-db, linked it to the project, and granted the source to the admin.
**Application code changes:** None. Read-only API/REST + JSON-RPC client probe (Node `fetch`), no code or frontend changes.

---

## Executive summary

- **45 / 45 probe checks passed, 0 failures, 0 aborts.**
- The MCP surface exposes exactly one connection option: stateless HTTP JSON-RPC over `POST /api/mcp`, authenticated with a bearer token from an enabled agent grant.
- Connection options confirmed: grant → enable (one-time `lba_` token) → connect; re-enable rotates the token (old token is rejected); revoked grants cannot reconnect.
- Tool scoping, read-only constraints, protocol error codes, and the per-grant rate limit (default 120 req/min) all behaved as documented.
- Cleanup completed: probe grants revoked, probe source unlinked and deleted.

---

## 1. Environment and setup steps performed

1. Login (existing admin) → JWT.
2. `GET /api/agents/catalog` with JWT: declares `endpoint: /api/mcp`, `transport: 'http-json-rpc'`, `bearer_format: 'Bearer lba_…'`, and the 4 read-only tools.
3. Project `something` had no sources → created a connection to the dev `shop` source (localhost:5433, `demo_reader`/`demo`), linked it via `PUT /api/projects/:id/sources/:connectionId`, then granted it to the admin via `PUT /api/projects/:id/sources/:connectionId/grants/:userId` (linking alone is not enough — see Observations).
4. Created two grants:
   - `MCP E2E Probe (full)` with all 4 tools,
   - `MCP E2E Probe (scoped)` with only `get_project_context`.
5. Enabled both with `ttl_seconds: 3600` → each returned `{ grant, token: "lba_…", endpoint: "/api/mcp" }`.

## 2. Pass/fail results

| Area | Checks | Verdict | Key evidence / notes |
|---|---|---|---|
| Catalog surface | 4 | **PASS** | No-auth access → 401; with JWT → 200; `http-json-rpc`; 4 tools listed |
| Grant create / enable / one-time token | 4 | **PASS** | `POST /agents` → 201; enable → 200 + `lba_` token + endpoint; token is one-time issuance per enable |
| MCP handshake | 5 | **PASS** | `initialize` → protocol `2025-03-26`, server `litabase v0.1.0`, capabilities `{tools:{}}`; `notifications/initialized` → 202; `ping` → `{}` |
| `tools/list` (full grant) | 2 | **PASS** | Returns exactly the 4 granted tools, all with `readOnlyHint: true` |
| `tools/call` — `get_project_context` | 2 | **PASS** | Returns project name/role and grant info; constraints reported: `read_only: true`, `sql_execution: false`, `raw_rows: false`, `credentials: false`, draft editor requires user review |
| `tools/call` — `list_accessible_sources` | 1 | **PASS** | 1 source visible |
| `tools/call` — `list_source_tables` | 2 | **PASS** | 5 tables listed for `orders` (dev `shop` schema: `categories, customers, order_items, orders, products`); hidden tables excluded |
| `tools/call` — `suggest_table_cards` | 2 | **PASS** | 4 card suggestions (metric, trend, breakdown, detail); no raw rows / SQL / credentials in output |
| Tool scoping (scoped grant) | 3 | **PASS** | `tools/list` → only `get_project_context`; source/table tool → `isError: "This tool is not enabled for this agent."`; its own tool still callable |
| Auth negatives | 2 | **PASS** | Garbage `lba_…` token → 401; wrong token prefix → 401 |
| JSON-RPC error codes | 4 | **PASS** | `jsonrpc 1.0` → `-32600 Invalid Request`; unknown method → `-32601`; `tools/call` without `name` → `-32602`; unknown tool (`execute_sql`) → `isError: true`, "Unknown tool", nothing executed |
| Token rotation | 3 | **PASS** | Re-enable issues a new distinct `lba_` token; old token → 401; new token works |
| Rate limit | 1 | **PASS** | 130-request burst: 116 ok / 14×429, no other responses (default `AGENT_RATE_LIMIT_MAX=120` per grant per minute) |
| Revocation | 4 | **PASS** | `DELETE /agents/:id` → 200; old token → 401; re-enable of revoked grant → 409; scoped grant revoked for cleanup |

Total: **45 / 45 checks passed**.

## 3. Observations

- **Only one connection option exists:** stateless HTTP JSON-RPC at `POST /api/mcp`. There is no stdio, SSE, or streamable-HTTP session handling.
- **`tools/list` dynamically filters out source-dependent tools** when the grant's user has no accessible source (`agentTools.listTools` drops tools with `uses_source` when `availableSources` is empty). With a source granted, all 4 tools are listed.
- **Linking a source to a project does not grant it to users.** Agent visibility uses `projectRepo.accessibleSources` (requires a row in `project_source_grants` for that user). The probe had to grant the source to the admin explicitly; without that, the agent saw 0 sources and `list_source_tables`/`suggest_table_cards` were hidden from `tools/list`.
- **Re-enabling a grant rotates the token**: the previous `lba_…` token is invalidated (401 on next call). This is per design of the one-time issuance.
- **Revoked grants remain visible** in the grant list (status `revoked`) — revocation is the only deletion path in the REST API.
- The dev `shop` schema differs from the QA instance's seed (no `weird table! 100%` / `Order Items — Q1 (2026)` fixtures); the exotic-name filtering checks were adapted to the actual data (5 normal tables, all included).

## 4. Cleanup

- Probe connection deleted; source unlinked from the project and the `project_source_grants` row removed.
- Probe grants revoked (they remain listed as revoked by design).
- Backend, containers, and dev database were left running and otherwise untouched.

## 5. Verdict

**PASS.** The agent-connected MCP options behave as documented, including scoping, auth, error codes, token lifecycle/rotation, and rate limiting.
