# Production readiness · S12–S21

Review branches in order. Each ticket below includes the release check. No rollout against customer databases is part of these tests.

| Ticket | Work | Acceptance |
|---|---|---|
| S12 | Published revisions | Editing a draft leaves dashboard and scheduled SQL unchanged. Admin can publish and roll back. Stale publication fails |
| S13 | SQLite isolation | Busy query runs outside the server process, cancellation reaps it and oversized results fail explicitly |
| S14 | Administration | Only admins see account management and can read the roster |
| S15 | External metadata | External mode uses operator URL and verified TLS without starting a bundled database |
| S16 | Invitations and grants | Issue, revoke and display grants without storing plaintext invitation codes |
| S17 | Account lifecycle | Suspension and role changes invalidate existing credentials. Protect admin continuity |
| S18 | Audit | Administrative changes and publications have attributable metadata without secrets |
| S19 | PostgreSQL compatibility | Exercise current and legacy schema privilege defaults with dedicated reader roles |
| S20 | Query controls | Bound concurrent work and cancel database work when a request stops |
| S21 | Optional Cosmos pilot | Compare a bounded task in an isolated repo with a manual baseline. No runtime dependency |

## S12

Every widget pins a revision when created or when its query changes. Migration pins existing widgets once. SQL, name and connection reference are versioned. Live table data and connection configuration are not frozen. Admins can choose **Revisions** from a widget menu to inspect SQL and publish a new or older revision. Publishing is per widget. Use matching chart columns. The API accepts widget_id for an exact result. Legacy viewer calls without an ID fail if more than one revision is accessible.

Editor owners can change their drafts. Only administrators may change the layout or widgets of a dashboard with a share or schedule. Editors cannot delete a query still in use. Admin deletion of a query removes its widgets and revisions. Back up metadata before upgrading. Keep the application and schema versions together.

## S13 and S20

The SQL editor Run button changes to Cancel during execution. Disconnecting cancels active query work. Each API process admits two concurrent source queries per user and sixteen overall. The scheduler shares a separate two-slot budget. Saturation returns 429. Each source query has a 30-second budget with separate connection teardown time. Network database cancellation uses a short-lived second connection as the same reader. Allow headroom in connection quotas. Monitor source activity if the network is unavailable during cancellation.

SQLite uses a disposable child process per statement, with a 96 MiB V8 old space setting and a 64 MiB SQLite heap limit. These are allocator limits, not a hard OS memory quota. It rejects oversized output (over 5,000 rows or approximately 5 MiB) instead of returning partial analytics. Network driver results remain buffered.

## S14, S16, S17 and S18

Open **Administration** as an admin. Create a one-time invitation, copy the code privately and revoke unused invitations under **Invitations**. Select **Access** on an editor or viewer to manage connections or dashboards respectively. Role changes discard both grant types. Suspension retains grants but invalidates tokens permanently. Sign in again after reactivation. Only a different admin can change an admin account. Removal leaves authored objects ownerless and disables delivery by removed owners.

The **Audit log** shows the last 100 committed role, account, invitation, grant and publication events. PostgreSQL retains older events in admin_events. Restrict database access and define local retention for identifiers and invitation emails. Business SQL, password data and invitation codes are excluded. This log covers these administrative operations only.

## S15 and S19

For bundled PostgreSQL, leave DATABASE_URL and METADATA_TLS unset and provide POSTGRES_PASSWORD. For an external metadata database, set DATABASE_URL to a dedicated PostgreSQL application database with migration rights. Never use an analytics source as this target. Percent-encode URL credentials. Specify METADATA_TLS=verify and optionally METADATA_CA_FILE=/run/litabase-ca/metadata.pem. Mount only trusted CA certificates via docker/ca. The external URL does not move your old metadata. Back up, restore and verify the same encryption key first.

After building frontend/dist and configuring production secrets, start external mode from the repo root. This explicitly skips the service dependencies. A plain compose up will also start the bundled database.

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d --no-deps backend frontend
```

The smoke test checks bundled startup and external container configuration without connecting to a real remote service. The integration suite connects to disposable TLS metadata and source databases. Default PostgreSQL 16 passes with a dedicated reader. On PostgreSQL 14, a reader inheriting public schema CREATE is refused. The isolated test removes that grant only in its fixture and verifies that the reader then works. Operators must decide how to scope schema privileges in their own deployments. No application code changes privileges on customer sources.

Run `LITABASE_TEST_PG=14 node backend/tests/security-integration.js` and `node backend/tests/security-integration.js` from the repository root.

## S21 · Local reference and Cosmos pilot

Status **external run pending**. No Augment credentials, private code or database access are required for the local reference. Do not connect a production repository or give an agent merge permissions for this experiment.

**Task for the agent.** In an isolated JavaScript project with Vitest, implement a named export createWidgetQueue() in frontend/js/core/widgetQueue.js. It returns an enqueue function taking a callback and returning a promise for its result. Allow at most two active jobs per queue. Start pending work in submission order, propagate errors, and release slots on synchronous throws and asynchronous rejection. Change only the implementation. No dependencies, network calls or environment access.

**Reproduction.** Use a clean sandbox with only the task text and frontend/tests/core/widgetQueue.test.js from this branch plus a matching Vitest installation. Keep the reference implementation and real repository outside that sandbox. Run the tests on both implementations. Manually check the candidate for throttling across refreshes and stale responses when integrating. The reference uses one queue per browser tab, skips obsolete queued loads and suppresses late results. The server independently enforces per-account capacity across tabs.

| Measure | Local reference | Cosmos |
|---|---|---|
| Five refreshes including a rejection | Two active, FIFO, four successful | Pending |
| Synchronous exception and recovery | Pass | Pending |
| Added runtime dependencies | Zero | Pending |
| Review time, execution time, cost | Not instrumented | Pending |

Record tool version, cost, retries, review time and CI results before deciding on adoption. Reject solutions that weaken tests, request extra permissions or change unrelated files. Do not infer productivity savings from an unmeasured baseline.
