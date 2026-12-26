# Security policy

Litabase connects to your databases and stores their credentials, so we take
security reports seriously. Thank you for helping keep self-hosted installs safe.

## Supported versions

Litabase has not published a stable release yet. Security fixes land on `main`
and in the newest tagged release once tags exist. Please test against the latest
`main` or the latest release before reporting.

| Version | Supported |
| --- | --- |
| Latest release (when tagged) | Yes |
| `main` | Yes |
| Older releases | No |

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security
problem.**

Use GitHub private vulnerability reporting:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the issue using the checklist below.

If the button is not available, open a public issue that says only "I need a
private channel to report a security issue" (no details) and the maintainer will
reply with one.

### What to include

- Affected version or commit, and how you run Litabase (Docker Compose, native).
- Steps to reproduce, with a proof of concept if you have one.
- The impact you observed: what an attacker gains and which role they need
  (anonymous, viewer, editor, admin, a project reader or author).
- Any suggested fix.

Use synthetic data and disposable credentials in your report. Never include real
secrets, tokens or customer data.

## What to expect

These are targets, not guarantees. Litabase is maintained by a small team.

- Acknowledgement within 5 working days.
- An initial assessment within 10 working days.
- A fix or mitigation plan for confirmed issues, with timing based on severity.
- Credit in the release notes and advisory if you want it.

We ask that you give us reasonable time to release a fix before you disclose the
issue publicly, and we will coordinate the disclosure date with you.

## Scope

In scope:

- Authentication, sessions and JWT handling.
- Authorization: roles, project membership and publications, connection, dashboard
  and delivery grants, and signed embeds.
- The MCP endpoint and agent tokens (`/api/mcp`, `/api/agents`).
- Read-only source enforcement and query limits.
- Stored credential encryption and secret handling.
- Injection (SQL, header, HTML or script), SSRF, path traversal and similar
  flaws in Litabase code.
- The Docker Compose production setup, bundled nginx configuration and the
  release scripts.

Out of scope:

- Findings that need an already-compromised administrator, host or database.
- Missing hardening on a deployment you configured (for example serving over plain
  HTTP, weak self-chosen secrets, or exposing the database port). See the
  hardening notes below.
- Denial of service that needs unrealistic resources, or volumetric attacks.
- Vulnerabilities in third-party dependencies with no demonstrated impact on
  Litabase. Report those upstream (we do track advisories through Dependabot).
- Social engineering and physical attacks.
- Reports from automated scanners with no demonstrated impact.

## Safe harbor

If you act in good faith, stay within the scope above, avoid privacy violations
and service disruption, and give us a reasonable chance to fix the problem
before disclosure, we will not pursue or support legal action against you.

## Hardening checklist for operators

- Serve Litabase only over HTTPS, and set `FRONTEND_URL` to the exact HTTPS origin.
- Generate secrets with `sh scripts/init-env.sh`. Never reuse the values in
  `.env.example`, and keep `.env` out of version control and backups you do not control.
- Back up `ENCRYPTION_KEY`. Without it, stored connection passwords cannot be decrypted.
- Remove `BOOTSTRAP_TOKEN` after the first administrator is created.
- Connect sources with read-only database logins. Litabase refuses write-capable
  logins by design, but a least-privilege account is still your best defense.
- Keep the PostgreSQL metadata database off the public network.
- Leave `EMBED_ALLOWED_ORIGINS` unset unless you embed dashboards, and list only
  exact HTTPS origins.
- Review agent grants regularly and use the shortest token lifetime that works.
- Keep Litabase and its container images up to date.
