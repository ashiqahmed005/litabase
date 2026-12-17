# December 17 · Security and production tickets

Stack the branches in order. Each ticket's exit check is a release requirement. Do not deploy before reviewing existing accounts, dashboard sharing, report recipients and database privileges. This register covers the immediate fixes, not the full product roadmap.

| ID | Branch | Owner | Depends on | Acceptance |
|---|---|---|---|---|
| S01 | security/s01-s05-access | API | — | Viewer ad hoc runs return 403 before execution. Editor runs require a source grant |
| S02 | security/s01-s05-access | Identity | — | Single atomic admin claim, closed registration, one-use expiring invitations and live role checks |
| S03 | security/s01-s05-access | API | S02 | Shared dashboard widgets run for a viewer. Unshared and revoked IDs fail |
| S04 | security/s01-s05-access | API | S02 | Only admins manage connections. Metadata is scoped by source |
| S05 | security/s01-s05-access | API | S03 | No saved SQL or connection secrets in viewer responses |
| S06 | security/s06-s08-data | Database | S04 | Require scoped source credentials, read-only sessions and read-only SQLite files |
| S07 | security/s06-s08-data | Database | — | Verify source TLS with system or configured CA. Reject invalid certificates |
| S08 | security/s06-s08-data | Database | — | Authenticated encryption, legacy migration and recovery procedure |
| S09 | security/s09-s10-verification | QA | S01–S08 | Regression tests cover denied and permitted paths including revocation |
| S10 | security/s09-s10-verification | Operations | S07–S08 | Bundled PostgreSQL starts, external TLS verifies peers and production health passes |

## Access administration

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:384795b2f8d793d2bcb079c9c5987e489788b0751e78eb181e8277a50425bd5b -->

Use the existing authenticated JSON API with an admin bearer token. For a fresh database in any environment, set `BOOTSTRAP_TOKEN` to a random secret of at least 32 characters and enter it in the registration code field. Remove it after claiming the instance. Without a configured token, administrator enrollment is disabled.

<!-- /coderabbit-ai-generated:v1 -->

- POST /api/auth/invitations with email and role (viewer or editor). Give the returned code privately to that email owner. It expires in 24 hours. Issuing another code for the email invalidates the first.
- PUT /api/auth/grants with email, resource (dashboard or connection), id (resource UUID) and enabled (boolean). Set enabled to false to revoke. Share dashboards only with viewers and grant approved connections only to editors. Existing viewers start without shares. A dashboard share permits the full result of each pinned query, including newly pinned queries. Review the result columns before sharing.
- Editors can author on granted connections and manage their own dashboards. Administrators control schedules. Review legacy editor schedules before reassigning them to an admin. Review existing users in the metadata database and remove unauthorized accounts before exposure.

## Source and encryption upgrade

Stop old writers and take a verified metadata backup with a separately secured copy of ENCRYPTION_KEY. Keep the exact existing key through the upgrade. On fresh installations generate a unique secret with `openssl rand -hex 32`. The migration locks and converts CBC records to authenticated v2 ciphertext in one transaction. CBC cannot prove historic integrity. Verify known connections after migration. A failure rolls back the database transaction. To downgrade, restore the matching pre-upgrade backup and key with the old release. Never mix old writers with v2 readers.

Use dedicated logins with SELECT only on approved tables or views. Restrict callable routines, role membership and public schema privileges at the source. PostgreSQL preflight refuses privileged roles, schema creation and table writes. MySQL supports explicit USAGE, SELECT and SHOW VIEW grants only. Login checks do not replace DBA approval of which data is visible. Mount SQLite files read-only. Enable TLS for remote sources. Set SOURCE_CA_FILE to the server-side path of a trusted PEM CA bundle for private certificates. Restart after configuration changes. Test certificate trust and hostname matching before rollout.

## Verification and rollout

- Run `npm test -- --runInBand` in backend and `npm test && npm run lint && npm run build` in frontend after installing locked dependencies.
- From the repository root run `node backend/tests/security-integration.js` with Docker and OpenSSL. It creates private disposable PostgreSQL 16 and MariaDB 10.4 instances on random loopback ports. It exercises production settings, concurrent bootstrap, invitation expiry, grants, revocation, source certificate rejection and custom trust, read-only logins and transactional migration rollback. MariaDB covers the MySQL driver. Qualify the exact target MySQL server separately.
- Run `sh backend/tests/compose-smoke.sh` for the isolated production API and metadata database startup check. This does not start nginx or send reports.
- Bundled production metadata uses METADATA_TLS=disable on the private postgres service. For external metadata set DATABASE_URL and METADATA_TLS=verify, mount a trusted CA and set METADATA_CA_FILE as needed. Do not mix URL SSL options with this policy. For customer sources, select TLS explicitly. Use only a private network for plaintext connections.
- Before a real rollout, review the accounts and grants with the installation owner, replace privileged source logins, and verify backups. The automated checks never access an existing installation. No accounts are removed automatically.

## S11 · Review follow-up

Merge after S10. Editors need both ownership and an active connection grant to update or delete a saved query. Administrators may manage any query. Users with a source grant can still inspect or run other authors' queries on that source. Shared widgets and reports follow the live query, so use an admin-owned copy for a centrally controlled report.

PostgreSQL preflight also refuses direct or inherited server file and program roles. Check existing source logins before upgrading. PostgreSQL installations with legacy public schema CREATE grants (particularly pre-15 databases) may fail the reader check. Ask the database owner to review effective privileges before changing shared schema grants.

Before rollout, inventory every widget connection. An editor loses visibility of their dashboard when any pinned source lacks a grant, including widgets added by administrators. Restore access only after review. Role checks remain live on every request.

For Compose place public CA certificates only in docker/ca and use container paths such as SOURCE_CA_FILE=/run/litabase-ca/source.pem and METADATA_CA_FILE=/run/litabase-ca/metadata.pem. Use METADATA_TLS=verify when overriding DATABASE_URL for an external server. Additional CAs supplement Node's default public roots. Keep private keys outside the mounted directory.

Follow-up rollout work remains for SQLite execution isolation and administrative user management. Review S11 independently before merging the stack.
