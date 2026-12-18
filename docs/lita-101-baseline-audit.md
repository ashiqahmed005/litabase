# LITA-101 · Baseline feature and open PR audit

**Snapshot:** 2026-12-18
**Audited source:** `main` at `c1e35955720155f9c2bec451e8bde22d9cb6706f`
**Auditor:** Litabase Principal Architect (Codex)

This audit records what is already merged, which acceptance gaps remain, and where open pull requests overlap the roadmap. It is intended to prevent duplicate implementation. CI status below is for each PR head at the time of review; it does not prove that the branch has been revalidated against current `main`.

## Baseline

- PR #42 is merged to `main`. It integrates the S12–S22 security and execution work, the E1–E3 verification work, and I0–I4 self-hosted installation and recovery work. GitHub CI and Docker checks passed on its head.
- S01–S11 are already merged. The browser visual regression work from PR #41 is also merged.
- The source and release guides document role and source grants, revision-pinned widgets, query cancellation and bounded concurrency, administrative audit events, a Docker-only image bundle, and encrypted metadata backup and restore.
- A separate local checkout had 31 untracked files and one deleted tracked screenshot when this audit began. They are local-only and were preserved outside this branch; none are included in this audit.

## Open pull requests

All six code PRs below are one commit ahead of their old base and 37 commits behind current `main`. The two dependency PRs are one commit ahead and 42 commits behind. Their existing CI runs are therefore historical evidence; refresh each branch and review its diff against current `main` before merge.

| PR | Scope | Existing head CI | Roadmap overlap | Review direction |
| --- | --- | --- | --- | --- |
| [#39](https://github.com/ashiqahmed005/litabase/pull/39) | SQL injection in editor/widget drill-down | Passed | Security; SQL identifier/value safety | Rebase on current `main`; independently inspect dialect quoting and connection-change behavior. |
| [#36](https://github.com/ashiqahmed005/litabase/pull/36) | PostgreSQL/MySQL query resource limits | Passed | LITA-107, LITA-108, E4 | Treat as one execution-limits stream; verify timeouts, buffered-result bounds, cancellation, connection cleanup, and SQLite compatibility. |
| [#32](https://github.com/ashiqahmed005/litabase/pull/32) | MySQL TLS hostname identity | Passed | LITA-110 / source TLS qualification | Rebase and verify DNS-name enforcement against supported MySQL driver versions. |
| [#31](https://github.com/ashiqahmed005/litabase/pull/31) | Production HTTPS for frontend/API | Passed | LITA-110; I0 deployment follow-up | Rebase and verify end-to-end TLS termination, proxy headers, health checks, and documented certificate setup. |
| [#28](https://github.com/ashiqahmed005/litabase/pull/28) | SMTP STARTTLS and certificate validation | Passed | LITA-110; scheduled-report delivery | Rebase and verify secure SMTP negotiation plus failure behavior; delivery receipt remains a separate operational check. |
| [#27](https://github.com/ashiqahmed005/litabase/pull/27) | CSV formula injection/field escaping | Passed | LITA-210 | Rebase and verify spreadsheet formula neutralization, quoting, and export limits. |
| [#17](https://github.com/ashiqahmed005/litabase/pull/17) | Frontend dependency group | Failed | Maintenance | Do not merge from the stale branch; inspect current manifests and lockfile, then refresh only still-needed updates. |
| [#14](https://github.com/ashiqahmed005/litabase/pull/14) | ESLint 10 | Failed | Maintenance | Prior review records an incompatible `eslint-plugin-import` peer range. Recheck current package metadata before deciding whether to defer or replace the plugin. |

## Merged work and remaining acceptance gaps

| Area | Already present | Still open |
| --- | --- | --- |
| Access, grants, credential protection | S01–S11 and S14–S18 are merged; E2/E3 integration checks cover migration mapping and role/source/revision/schedule authorization. | Retain E3’s separate real-mail-sink/receipt qualification where required; do not reopen grant implementation absent a new finding. |
| Query execution | S13/S20 add SQLite process isolation, cancellation and concurrency controls. | Network-driver result buffers and per-driver limits need qualification. Keep LITA-107/LITA-108 and E4 coordinated with PR #36 rather than implementing overlapping limit paths. |
| Audit | S18 records administrative changes and publication events. | LITA-109 should describe the remaining query/business-activity audit gap; do not duplicate the administrative event log. |
| Installation and recovery | I0–I2 and I4 code and local smoke cover clean startup, secrets, persistence, encrypted backup, fresh-volume restore, and session invalidation. | I3 still needs a safe source-change path and usability trial. I4 still needs separate-host restore and interrupted-migration/downgrade rehearsal. I0 public HTTPS is a separate deployment gate tracked by PR #31/LITA-110. |
| UTC baseline and reports | E1 fixture and documentation exist; E3 covers delivery authorization. | E1 timestamps for orders 101–108 remain provisional. Actual mail receipt and network result limits are not established by the SQL fixture. |
| CSV and transport | Existing export and security behavior is in `main`; PRs #27, #28, #31, and #32 add distinct hardening. | Review each current diff and update its matching acceptance record; do not mark the broad LITA-110 complete from partial TLS/CORS/rate-limit work. |
| Integration coverage | Security integration, clean-install, release-smoke, and Playwright workflows are in the repository and CI passed for PR #42. | LITA-113 is too broad as written (“CI passes”); close only after its intended target matrix is explicit and the current workflows are linked. |

## Backlog overlap and sequencing

1. Revalidate the six code PRs against current `main`; review #39 and #36 first because they cover SQL safety and query resource exhaustion.
2. Keep PR #31, #32, and #28 under the production transport/email milestone (LITA-110) with separate acceptance checks. Keep PR #27 attached to LITA-210.
3. Keep I3 and I4 acceptance gaps visible. Do not treat I6 platform qualification as ready until I3, I4, I5, and E4 have evidence.
4. I5 diagnostics is a distinct P0 backlog item; I1 is complete, so its dependency is met. Its export must remain redacted and its simulated failure cases must avoid printing environment values or credentials.
5. Phase 2–4 items remain planned. Existing single-table builder and drill-down MVPs do not satisfy the broader joins, linked dashboard-filter, reusable-model, or AI-analysis acceptance criteria.

## Source references

- `docs/security-tickets.md`
- `docs/production-milestone.md`
- `docs/E1-BASELINE.md`
- `docs/E2-UPGRADE.md`
- `docs/I0-INVENTORY-REPORT.md`
- `docs/pr-review-baseline.md` (historical review; revalidate its package conclusions on current `main`)
- [Current main commit](https://github.com/ashiqahmed005/litabase/commit/c1e35955720155f9c2bec451e8bde22d9cb6706f)
