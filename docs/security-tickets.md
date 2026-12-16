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

Use the existing authenticated JSON API with an admin bearer token. For a fresh production database set BOOTSTRAP_TOKEN to a random secret of at least 32 characters and enter it in the registration code field. Remove it after claiming the instance. Local development allows the first registration without a code unless configured. Never expose an unclaimed development server.

- POST /api/auth/invitations with email and role (viewer or editor). Give the returned code privately to that email owner. It expires in 24 hours. Issuing another code for the email invalidates the first.
- PUT /api/auth/grants with email, resource (dashboard or connection), id (resource UUID) and enabled (boolean). Set enabled to false to revoke. Share dashboards only with viewers and grant approved connections only to editors. Existing viewers start without shares. A dashboard share permits the full result of each pinned query, including newly pinned queries. Review the result columns before sharing.
- Editors can author on granted connections and manage their own dashboards. Administrators control schedules. Review legacy editor schedules before reassigning them to an admin. Review existing users in the metadata database and remove unauthorized accounts before exposure.

## Source and encryption upgrade

Stop old writers and take a verified metadata backup with a separately secured copy of ENCRYPTION_KEY. Keep the exact existing key through the upgrade. On fresh installations generate a unique secret with `openssl rand -hex 32`. The migration locks and converts CBC records to authenticated v2 ciphertext in one transaction. CBC cannot prove historic integrity. Verify known connections after migration. A failure rolls back the database transaction. To downgrade, restore the matching pre-upgrade backup and key with the old release. Never mix old writers with v2 readers.

Use dedicated logins with SELECT only on approved tables or views. Restrict callable routines, role membership and public schema privileges at the source. PostgreSQL preflight refuses privileged roles, schema creation and table writes. MySQL supports explicit USAGE, SELECT and SHOW VIEW grants only. Login checks do not replace DBA approval of which data is visible. Mount SQLite files read-only. Enable TLS for remote sources. Set SOURCE_CA_FILE to the server-side path of a trusted PEM CA bundle for private certificates. Restart after configuration changes. Test certificate trust and hostname matching before rollout.
