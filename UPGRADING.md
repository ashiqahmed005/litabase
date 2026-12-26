# Upgrading and migrating Litabase

This guide covers upgrading Litabase metadata and deployments between releases.
It applies to production Docker Compose installs and the internal Docker release
bundle. Litabase source databases are always read-only and are never migrated by
an upgrade.

For release preparation and tag rules, see [RELEASING.md](./RELEASING.md). For
bundle-specific commands and limitations, see
[docker/release/README.md](./docker/release/README.md).

## Supported upgrade paths

- `v0.1.0` is the first versioned release. Earlier pre-release `main` snapshots
  that use the `litabase_migrations` ledger in order from 1 through 21 are
  upgraded by applying pending migrations at startup.
- The upgrade smoke test covers the legacy fixture used by the existing
  compatibility tests and a project-era database at migration 11 upgraded
  through 21, including interruption, retry and restore.
- Downgrades are not supported in place. To roll back, restore a pre-upgrade
  backup into clean storage with the matching older release and original keys.
- If the metadata ledger is missing, has a changed checksum or reports a newer
  schema than the running release, stop and restore from a verified backup
  instead of editing `litabase_migrations` or migration files.

## How metadata migrations behave

The API runs pending migrations before listening:

- Migrations are append-only and are applied in one transaction under a
  PostgreSQL advisory lock, so concurrent starts are serialized.
- A failed migration rolls back both schema changes and ledger rows. Fix the
  cause and retry from a backup or restore; do not mark migrations by hand.
- Each ledger row records the migration version, filename and SHA-256 checksum.
  A checksum mismatch or a ledger newer than the binary stops startup.
- `GET /api/health/ready` only checks metadata connectivity. An administrator
  can check migration status and application version through
  `GET /api/admin/diagnostics`.

Migration milestones at `v0.1.0` (21 migrations total):

| Versions | Area | Operator impact |
|---|---|---|
| 1-11 | Baseline delivery, setup, schedule idempotency, audit, alerts, models, embeds, card types and visibility hide-lists | Existing metadata is preserved; legacy credentials in the old format are upgraded in place when `ENCRYPTION_KEY` is unchanged. |
| 12-16 | Projects, ownership freeze, project setup progress and sample project | Existing dashboards, queries and models keep their IDs, grants and legacy restrictions until an administrator explicitly assigns them to a project. Membership is never inferred from names or shares. |
| 17-20 | Draft keys, draft fingerprints, project dashboard publications, page and chart revisions | Existing widgets are pinned to baseline revisions and draft versions. Existing endpoints remain compatible; delivery and embeds recheck revision/access rules. |
| 21 | MCP agent grants | Adds scoped, expiring agent grants for `POST /api/mcp`. Existing data and grants are unchanged. |

Litabase does not alter source tables, views, roles or grants. Keep read-only
source logins with `SELECT` access only; Litabase refuses write-capable source
roles. Check source TLS and firewall rules separately if you changed them.

## Before you upgrade

1. Read [CHANGELOG.md](./CHANGELOG.md) for the target release and choose the
   exact release tag you intend to install.
2. Freeze metadata changes. Record current metadata counts, important
   dashboards, direct shares, project memberships/publications, embeds,
   schedules and threshold alerts.
3. Back up metadata from the running installation. Also protect a separate copy
   of the complete keys/secret store containing `ENCRYPTION_KEY` and
   `JWT_SECRET`. Keep the current release files and images for rollback.
4. Rehearse a restore into a fresh project/database using the old release and
   its matching keys. Keep backups off-host; the metadata dump contains
   encrypted connection credentials and must be handled as sensitive data.
5. Verify that schedules and threshold alerts are in the state you expect. Both
   schedulers start with the API; on restored or upgraded metadata, confirm
   alerts are disabled before starting the API and re-enable only after review.

`ENCRYPTION_KEY` must stay the same as the pre-upgrade data was encrypted with.
Lost or rotated `ENCRYPTION_KEY` makes stored source passwords unrecoverable.
Changing `JWT_SECRET` invalidates sessions and signed embed tokens.

## Upgrade a production Docker Compose install

The bundled PostgreSQL volume is internal-only. Back it up with `pg_dump` while
the old stack is running; for an external metadata database, run the equivalent
backup with your normal PostgreSQL tooling and preserve the matching keys.

```bash
# From the checkout and environment that started the old stack
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U litabase -d litabase -Fc --no-owner --no-acl > pre-upgrade-v0.1.0.dump
```

Keep `pre-upgrade-v0.1.0.dump` and your `.env`/secret store protected and
separate. Do not print secrets or paste them into tickets or logs.

Then upgrade from the target tag or matching release artifacts:

```bash
git fetch --tags origin
git checkout v0.1.0

cd frontend
npm ci
npm run build
cd ..

docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

If your deployment pins the backend image instead of building locally, replace
it with an image built from the same release tag (for example the GHCR semver
tag) and do not mix images or frontend assets from different versions. For an
external metadata database, pass `--no-deps` and start only `backend frontend`
as described in [README.md](./README.md). Set `METADATA_TLS=verify` and provide
`METADATA_CA_FILE` when a private CA is required.

Wait for `/api/health/ready` to return 200. The API only listens after startup
migrations succeed. Verify:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T postgres \
  psql -U litabase -d litabase -c \
  "SELECT version, filename FROM litabase_migrations ORDER BY version DESC LIMIT 3;"
```

Sign in as an administrator and check **Administration → System diagnostics**
for application version `0.1.0` and migrations status `ok` with all 21 migrations
applied (`applied` and `expected` values). Then verify representative dashboards,
grants, projects, embeds, and that schedules/alerts are only enabled where
intended.

## Upgrade the internal Docker release bundle

Follow the bundle-specific commands in
[docker/release/README.md](./docker/release/README.md), especially **Before
upgrade**, **Restore to a new project**, and **Upgrade and rollback**. The short
version is:

```bash
sh start.sh check
sh start.sh backup /private/backup/pre-upgrade.lita
```

Keep the old bundle (`images.tar`, `compose.yaml`, `start.sh`, `recovery.sh`,
`README.md`), the original private directory and its `keys.env` for rollback.
Rehearse a restore into a new Compose project. For an in-place upgrade, stop the
old stack with its original launcher, keep the same project name/private
directory/keys, place the new bundle files in the bundle directory and run:

```bash
sh start.sh
sh start.sh check
```

The launcher validates keys, loads the new images and starts the new stack. Check
the UI, API health, migration counts and representative dashboards. The bundle
restore pauses schedules, invalidates sessions and rotates `JWT_SECRET`; it does
not disable threshold alerts, so disable restored alerts in isolated metadata
before starting the API. Review and reissue invitations and re-enable reports
only after comparing counts and permissions.

## Rollback and recovery

1. Stop the new stack; keep the pre-upgrade backup and old release artifacts.
2. Restore the pre-upgrade backup into clean storage (a new Compose project/new
   database) with the matching old release and original `ENCRYPTION_KEY`.
3. Before starting the old version, confirm schedules and threshold alerts are
   disabled, sessions are invalidated and pending invitations are removed as
   required by your restore procedure.
4. Compare counts, grants, shares, embeds and representative query results, then
   reconcile changes made after the backup (especially revocations) before
   reopening access.
5. Never start the old release against metadata that has already been migrated
   by a newer release.

For detailed bundle recovery commands, see the recovery sections in
[docker/release/README.md](./docker/release/README.md) and the access-preservation
rules in [API.md](./API.md#upgrade-and-rollback).

## Run the upgrade smoke test locally

With Node.js, OpenSSL and Docker installed, from a development checkout:

```bash
cd backend
npm ci
npm run test:upgrade
```

The test starts a disposable PostgreSQL container, uses synthetic credentials
and data only, and checks both legacy upgrade/rollback behavior and project-era
upgrade interruption/retry/restore. The same command gates version-tag release
publication in `.github/workflows/release.yml`.
