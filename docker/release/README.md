# I2 · Internal Docker release

Use a **new installation** for this rehearsal. This bundle uses its own metadata volume. It does not import an existing installation. Use a matching Linux container architecture and Docker with Compose v2.24 or newer.

## Obtain the bundle

Download the Linux amd64 artifact from a successful trusted CI run and unpack it. Alternatively, on a connected build machine with the target architecture, run `sh docker/release/build.sh` from the repository root. The last line names the temporary output directory. Transfer compose.yaml, images.tar, start.sh and README.md together to an empty folder. No source tree or host Node installation is needed on the target.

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

## I3 · First dashboard

After registration, choose **Project setup** on Dashboards. Name the starter dashboard, confirm UTC and select **Try sample data** or a read-only database. Authorizing the source grants SQL and metadata access to your administrator account. Select a table, check its columns and save the row count. The dashboard stays private until shared. No AI or mail settings are required. **Finish later** preserves a successfully connected source on the server. Unsubmitted passwords and form entries are discarded.

The sample uses six synthetic SQLite orders created in memory for each read. Remove the starter query, dashboard and connection in that order to discard the example. For a database on the host, use host.docker.internal on Docker Desktop. On Linux configure a suitable host gateway or routable database hostname. Check the hostname against the TLS certificate. The API container's localhost refers to the API itself.

For SQLite, add an approved read-only bind mount to the backend service in the unpacked compose.yaml before starting. For example, set its volumes list to ["/absolute/path/report.db:/data/report.db:ro"] and enter /data/report.db in setup. Use a consistent export of the database. Back up the custom Compose configuration independently.
