# Contributing to Litabase

Thanks for your interest in Litabase. This guide explains how to set up a
development environment, what we expect from a pull request, and how changes are
reviewed.

By participating you agree to follow the [Code of Conduct](./CODE_OF_CONDUCT.md).
Report security problems privately as described in [SECURITY.md](./SECURITY.md),
never in a public issue.

## Ways to help

- **Report a bug** with the bug report template. A minimal reproduction and the
  version or commit you tested are the most useful details.
- **Suggest a feature** with the feature request template. Describe the problem
  first, then the solution you imagine.
- **Improve the docs**: fix a typo, clarify a step, add an example.
- **Pick up an issue** labelled `good first issue` or `help wanted`. Comment first
  so two people do not do the same work.

For anything larger than a small fix, open an issue before writing code so we can
agree on the approach. Litabase is intentionally small, self-hosted and read-only
against your data sources, and some good ideas do not fit that scope.

## Development setup

You need Node.js 20 or newer, npm 10 or newer, and Docker.

```bash
git clone https://github.com/ashiqahmed005/litabase.git
cd litabase
./dev.sh                 # PostgreSQL + demo databases in Docker, backend and frontend natively
./dev.sh --clickhouse    # also start the ClickHouse analytics demo
./dev.sh stop            # stop the Docker containers
```

Open `http://localhost:5173`. The README explains how to claim the first
administrator account with a bootstrap token and how to load the sample project.

## Project layout

```
backend/    Node.js / Express API (routes → controllers → repositories/services)
frontend/   Vanilla JS app built with Vite, plus the embedding SDK in frontend/sdk
docker/     Production nginx config and the internal release bundle
examples/   Runnable examples (embed sample)
API.md      The HTTP API contract, including permissions
```

Keep to the existing layering: routes wire HTTP, controllers hold business
logic, repositories own all SQL, and Joi schemas validate every request body.

## Running the checks

Run the checks that cover what you changed before you open a pull request.
CI runs the backend and frontend tests, lint, build, and database integration
checks. The Playwright visual check below is local-only.

```bash
# Backend
cd backend
npm ci
npm test                 # Jest
npm run test:coverage
npm run test:upgrade     # disposable PostgreSQL upgrade smoke test (Docker required)

# Frontend
cd frontend
npm ci
npm test                 # Vitest
npm run lint
npm run build
npm run test:visual      # Playwright screenshots (Docker required)
```

Some SQLite tests need the native `better-sqlite3` module. If `npm ci` cannot
build it on your machine, install the build tools for your platform or run the
backend tests in the Docker dev setup.

Database-level changes also need the integration check that CI runs
(`backend/tests/security-integration.js`, which invokes `upgrade-check.js` and
`project-upgrade-check.js`). It needs PostgreSQL. See `.github/workflows/ci.yml`
for the exact commands.

## Making a change

1. Fork the repository and create a branch from `main`
   (for example `fix/phone-card-grid` or `feat/csv-export`).
2. Keep the change focused. One concern per pull request is far easier to review.
3. Add or update tests. Bug fixes should include a test that fails without the fix.
4. Update the docs the change touches: `API.md` for routes, permissions and
   behavior, and `README.md` for features and configuration.
5. Run the checks above.
6. Open a pull request using the template and describe what changed and why.

### Rules that matter in this codebase

- **Migrations are append-only.** Add a new numbered file in
  `backend/src/db/migrations/` and register it in `backend/src/db/index.js`. Never
  edit a migration that has been released. Make migrations safe to re-run.
- **Release and upgrade docs:** update `RELEASING.md`, `UPGRADING.md` and
  `docker/release/README.md` when deployment, migration or upgrade behavior
  changes, and run `npm run test:upgrade` from `backend/` for migration changes.
- **Data sources are read-only.** Do not add a code path that writes to a user's
  source database.
- **Authorization is checked on every request.** New routes need an explicit role
  and, where relevant, grant or project-access checks, plus tests for the denied cases.
- **Never log or return secrets**: tokens, credentials, connection details or
  result data in audit events.
- **No secrets in the repository**, including tests, fixtures and screenshots.
  Use synthetic data only.
- **Frontend:** no inline scripts (the production CSP is `script-src 'self'`), no
  `innerHTML` with untrusted data, and keep charts accessible (labels, keyboard use
  and a data-table alternative).
- If you intentionally change the UI, update the visual snapshots
  (`npm run test:visual:update`) and review the changed images before committing.

## Commit messages and pull requests

- Write a short imperative summary, for example `Fix phone card grid specificity`.
  Maintainers often prefix tracker-linked work with an ID such as `LITA-123:`.
  You do not need one.
- Explain the *why* in the pull request description, and link the issue it closes.
- Include screenshots for UI changes (light and dark, desktop and phone).
- Mark the pull request as a draft until it is ready for review.
- Be ready to update your branch. Small follow-up commits during review are fine;
  we squash on merge.

## Review

A maintainer will review your pull request when CI is green. Expect questions
about security, permissions and migrations, since those are the highest-risk
areas. Reviews are about the code, not the person, and we aim to respond within
a week.

## AI-assisted contributions

Using AI tools is fine. You are responsible for what you submit: read and
understand it, run it, and make sure it follows this guide and does not copy
code you do not have the right to use.

## License

By contributing you agree that your contributions are licensed under the
[MIT License](./LICENSE) that covers the project.
