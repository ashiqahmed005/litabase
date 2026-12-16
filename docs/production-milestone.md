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
