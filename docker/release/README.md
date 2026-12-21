# I2 · Internal Docker release

Use a **new installation** for this rehearsal. This bundle uses its own metadata volume. It does not import an existing installation. Use a matching Linux container architecture and Docker with Compose v2.24 or newer.

## Obtain the bundle

Download the Linux amd64 artifact from a successful trusted CI run and unpack it. Alternatively, on a connected build machine with the target architecture, run `sh docker/release/build.sh` from the repository root. The last line names the temporary output directory. Transfer compose.yaml, images.tar, start.sh, recovery.sh and README.md together to an empty folder. No source tree or host Node installation is needed on the target.

The builder pins base images by digest and installs dependencies from lockfiles. The generated Compose file references local tags derived from image IDs. Tags are mutable. Use only a trusted archive and load it before startup. The archive contains no installation secrets.

## Start locally

Use a private folder on Linux or macOS with a POSIX shell and standard Unix utilities. From inside the unpacked bundle run

```sh
sh start.sh
```

Open http://127.0.0.1:8080. Read BOOTSTRAP_TOKEN privately from .litabase-private/keys.env and use it to register the first admin. Registration closes atomically after the first claim. Remove the BOOTSTRAP_TOKEN line after claiming and rerun the launcher. Future users need invitations. If you lose the token before claiming, restore the original private file from backup. Replacing the token cannot recover an existing admin account.

The launcher creates four random secrets using the local OS random device. The directory is mode 700 and keys.env is mode 600. Back up this directory securely alongside the matching metadata backup. Never commit it, upload it with the bundle, or share rendered Compose configuration. Docker administrators can inspect container environments.

For multiple installations set COMPOSE_PROJECT_NAME and LITABASE_PORT to distinct values and reuse those values for every invocation. Use a fresh project name if a litabase project already exists. The private directory name follows the project name.

## Operator-managed credentials

Before first startup, create .litabase-private/keys.env in the private folder with four independent random 64-character hex values, one per line. Use the same names below and no quotes, comments or blank lines.

```dotenv
POSTGRES_PASSWORD=<database-password>
JWT_SECRET=<signing-key>
ENCRYPTION_KEY=<credential-key>
BOOTSTRAP_TOKEN=<first-admin-code>
```

The launcher ignores inherited credential variables. An existing .env blocks automatic generation. For an I1 handoff preserve all original credentials and project settings, including the original bootstrap code for initial validation. Never generate replacements to bypass validation. If startup reports missing keys, stop and restore the original private directory. If a launch was interrupted, confirm no other launcher is running before clearing a stale lock directory.

Only nginx publishes a loopback port. PostgreSQL and the API stay inside Compose. The API starts listening after migrations and scheduler setup. nginx checks the UI and proxied health endpoint. All three services restart unless stopped. This local HTTP bundle does not provide public HTTPS or SMTP.

## Stop and recreate

Run `sh start.sh down` to stop and `sh start.sh` to recreate. Reuse the same project name, archive and secrets when starting again. Keep the previous bundle for rollback testing. Do not start an older version on migrated data without a compatible backup and a verified restore plan.

## Verification

Run `sh backend/tests/release-smoke.sh` from a development checkout with Node, OpenSSL and Docker. It builds and loads the archive, disables pulls and builds during startup, checks frontend assets, registers an administrator and verifies login after recreation. It checks credential separation using a second project and deletes only the temporary test volumes. The test reuses the builder daemon. A separate disconnected host and browser walkthrough remain to be qualified.

## Diagnostics and troubleshooting

The API exposes `/api/health/live` for process liveness and `/api/health/ready` for readiness. Readiness checks only the Litabase metadata database; it does not test configured analytics sources. A `503` reports a fixed `metadata: unavailable` status without returning database URLs or driver errors. Compose waits for readiness before marking the backend healthy.

An administrator can open **Administration → System diagnostics** to inspect API, metadata, and migration status and download a JSON report. The export contains only application/runtime versions, uptime, timestamps, and bounded status values. It excludes environment settings, credentials, database addresses, account data, SQL, and query results. If the API is unavailable, the page cannot fetch the admin report; use the local checks below.

| Symptom | Safe check and next step |
|---|---|
| Metadata database unavailable | Check that Docker is using the expected context and that the `postgres` service is healthy. From this bundle run `sh start.sh check` to verify metadata connectivity, migration history, and encrypted credential readability. Review container logs locally; redact them before sharing. |
| Port already in use | Set a free `LITABASE_PORT`, for example `LITABASE_PORT=8081 sh start.sh`, and reuse that value for later commands. Do not remove another project's container or volume to free the port. |
| Metadata volume is unwritable or PostgreSQL stays unhealthy | Check available Docker disk space and the `postgres` container's health/logs. The named volume is managed by PostgreSQL; do not change ownership, run `chmod` on its files, or delete it as a troubleshooting shortcut. Back up before repair. |
| Startup is blocked by a pending or mismatched migration | The API does not listen until startup migrations succeed, so the UI cannot report this failure. Run `sh start.sh check`; retain the original bundle and private keys, and restore from a verified backup if recovery is needed. Never edit `litabase_migrations` by hand or regenerate keys for existing data. |

Do not share `keys.env`, rendered Compose configuration, or unredacted logs. The diagnostic JSON is safe to attach to a support request; review any additional files separately.

## I3 · First dashboard

After registration, choose **Project setup** on Dashboards. Name the starter dashboard, confirm UTC and select **Try sample data** or a read-only database. Authorizing the source grants SQL and metadata access to your administrator account. Select a table, check its columns and save the row count. The dashboard stays private until shared. No AI or mail settings are required. **Finish later** preserves a successfully connected source on the server. Unsubmitted passwords and form entries are discarded.

The sample uses six synthetic SQLite orders created in memory for each read. Remove the starter query, dashboard and connection in that order to discard the example. For a database on the host, use host.docker.internal on Docker Desktop. On Linux configure a suitable host gateway or routable database hostname. Check the hostname against the TLS certificate. The API container's localhost refers to the API itself.

For SQLite, add an approved read-only bind mount to the backend service in the unpacked compose.yaml before starting. For example, set its volumes list to ["/absolute/path/report.db:/data/report.db:ro"] and enter /data/report.db in setup. Use a consistent export of the database. Back up the custom Compose configuration independently.

## I4 · Backup and recovery for the bundled PostgreSQL service

Use a private working directory on an encrypted disk. The launcher temporarily holds a plaintext dump in the private lock directory and removes it on exit. After a hard interruption inspect the stale lock and protect or discard the temporary dump before proceeding. The pilot supports compressed metadata dumps up to 128 MiB and needs enough RAM for several copies. External databases, uploaded files and customer source data require separate backups.

### Before upgrade

1. Keep the current release files, including images.tar and your exact Compose configuration. Record the project name, custom mounts, port and release commit. Keep a separately protected recovery copy of the complete keys.env in a secret manager. Losing ENCRYPTION_KEY makes the encrypted archive and saved credentials unrecoverable.
2. Pause changes. With the original installation running, use the commands below from the original bundle directory. The read-only check verifies migration history, decrypts stored credentials and prints the schema version and counts. Keep those counts with the archive. Choose a new private destination for each backup. Relative paths resolve inside the bundle directory.
3. Copy the encrypted archive off-host. Rehearse a restore before upgrading and keep the last known good backup until the next successful restore test. A suggested starting retention is seven daily and four weekly backups, adjusted to local requirements.

```sh
sh start.sh check
sh start.sh backup /private/backup/pre-upgrade.lita
```

The archive is an authenticated AES-256-GCM envelope over a PostgreSQL custom dump. It includes application configuration in metadata. Keep host settings and release files separately. The application key derives the archive key. An archive alone cannot restore the installation.

### Restore to a new project

Restoring rotates JWT_SECRET to invalidate sessions while preserving ENCRYPTION_KEY. Save the new keys.env separately after recovery. If the metadata volume is missing, startup stops to prevent accidental reinitialization.

Only restore a trusted archive from the corresponding release. Use the same architecture and a clean, private bundle directory. Copy the original keys.env from protected storage to .recovered-private/keys.env with directory mode 700 and file mode 600. Leave the old volume untouched.

```sh
export COMPOSE_PROJECT_NAME=recovered
export LITABASE_PORT=8090
sh start.sh restore /private/backup/pre-upgrade.lita
sh start.sh
sh start.sh check
```

Restore refuses an initialized target, verifies the archive before importing, restores in one transaction, pauses every schedule, invalidates existing sessions and removes pending invitations. Compare counts, sign in, check grants and refresh a pinned dashboard. Review recipients and permissions before manually enabling any report. Reissue invitations individually. If restore fails after import begins, leave the pending marker in place and use a new project for the retry.

### Upgrade and rollback

Rehearse the new bundle against a restored copy. Stop the old services using their original launcher. Keep the same project name, private directory and original keys when upgrading in place. Start the new version and verify counts and representative dashboards. The migration lock serializes changes. Failed migrations roll back. Newer or changed migration history blocks startup. After interruption verify the history before resuming. For downgrade use the prior release and its matching pre-upgrade backup in a new project. Never run old binaries against migrated storage. Reconcile any changes made since the backup before switching traffic.
