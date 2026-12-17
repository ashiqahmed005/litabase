# E2 · Metadata upgrades and access review

Back up the metadata database and preserve the matching encryption key before updating. Rehearse on an isolated copy. The first upgraded start runs the existing schema as version 1 under the migration lock. Schema changes, migration history and credential upgrades commit together. Later starts check the ordered history and still verify credentials.

Keep backend/src/db/schema.sql immutable. Add each new transactional SQL file under backend/src/db/migrations and append its relative path to the migrations list in backend/src/db/index.js. Update the integration test's expected version count. A missing, changed or newer history entry stops startup. Investigate the release and database pairing before retrying. Never edit checksums to bypass this check. The ledger checks applied files and does not detect manual changes to live tables.

After upgrade, sign in as an existing administrator. In administration, review users, dashboard grants for viewers and connection grants for editors. Assign only approved resources and verify with each role. Existing grants are retained. The upgrade creates no implicit grants. If recovery is required after a committed upgrade, restore the pre-upgrade backup with its original key and matching application version.

Run both commands from the repository root with Docker and backend dependencies installed.

```sh
node backend/tests/security-integration.js
LITABASE_TEST_PG=14 node backend/tests/security-integration.js
```

The test harness creates a separate disposable database with the original 89b9da2 schema, three users and a pinned query. It checks rollback, concurrent upgrades, API visibility before and after mapping, persistent revision IDs and checksum rejection. Actual browser usability and a production-scale restore remain separate checks.

## E3 · Source and delivery permissions

Version 2 adds per-dashboard delivery permissions. Existing connection grants authorize SQL and metadata. No admin grants are inferred. After upgrading, administrators must use **Administration → My access** to grant their own approved connections before testing a source, running SQL or resuming reports. Connection administration stays available for recovery. Use restricted database credentials because SQL access covers everything those credentials can read.

Only grant editor delivery on dashboards they own when they may choose recipients. Each pinned source also requires a live connection grant for the schedule owner. Removing a grant suppresses affected runs. Review recipients before restoring access because existing active schedules can resume. Viewers can refresh granted publications only. Existing schedules with missing or suspended owners require remediation.
