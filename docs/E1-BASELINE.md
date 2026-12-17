# E1 · UTC analytics baseline (#19)

Run from the root with Docker and backend dependencies installed.

```sh
node backend/tests/security-integration.js
LITABASE_TEST_PG=14 node backend/tests/security-integration.js
```

Both exited 0 locally. The default run also verified MariaDB reader restrictions. The new comparison runs only on PostgreSQL. CI runs both commands alongside backend and frontend coverage, frontend build and Compose checks.

## Fixture v1

The read-only VALUES expression in backend/tests/fixtures/orders-utc.sql creates no persistent objects. Map order_timestamp to created_at and amount to total when comparing the demo schema. Never run the demo seed for this test. The clock is fixed at 2026-03-16 12:00 UTC. Compare the two complete Monday weeks starting March 2 and 9 with exclusive upper bounds.

The available source lists dates for 101–108. Their times are provisional boundary cases pending verification against Draft 2. Order 109 follows the proposed Notion timestamp. Results include the unassigned customer, exclude the cancelled order and count the null amount only toward completed rows. Expected revenue moves from 200.00 to 190.00 (−10.00, −5%). Five completed orders have four prices, median 35 and mean 47.50. PostgreSQL numeric columns arrive as strings.

## Current execution paths

| Entry | Observed behavior or code path |
| --- | --- |
| queries/run | queryController.runAdHoc calls queryRunner.runQuery. Admin and granted editor return identical fixture rows. Viewer receives 403. Existing SELECT 42 covers an ungranted editor receiving 403. |
| Saved queries and widgets | queryController resolves SQL before runQuery. Existing integration checks exercise viewer publication, draft edits and rollback with scalar results. |
| Schedules | scheduler invokes runQuery with widget SQL. Existing tests check pinned output. Actual mail receipt remains open. |
| Metadata and connection tests | queryRunner lists tables and columns. connectionController checks SELECT 1. |
| Drivers | PostgreSQL uses extended queries, MySQL uses execute and SQLite uses a bounded child process. Network result limits remain open. |

Studio, scheduled comparisons and Vibe have not been qualified against this fixture. No schema or runtime changes. Reverting the E1 commit removes only tests and this inventory.
