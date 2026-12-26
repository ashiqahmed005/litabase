## What and why

<!-- What does this change, and why is it needed? Link the issue: "Closes #123". -->

## How was it tested

<!-- Commands you ran, and manual steps. Include screenshots for UI changes (light and dark, desktop and phone). -->

## Checklist

- [ ] The change is focused on one concern.
- [ ] Tests added or updated (bug fixes include a test that fails without the fix).
- [ ] `npm test` passes in `backend/` and/or `frontend/`, and `npm run lint` and `npm run build` pass in `frontend/`.
- [ ] `API.md` and `README.md` updated if routes, permissions, behavior or configuration changed.
- [ ] New migrations are append-only, numbered, registered in `backend/src/db/index.js`, and safe to re-run.
- [ ] New routes have explicit role and access checks, with tests for the denied cases.
- [ ] No secrets, credentials or real data in code, tests, fixtures or screenshots.
- [ ] UI changes keep keyboard use, labels and the data-table alternative for charts working; visual snapshots updated if intended.

## Risk and rollout

<!-- Anything reviewers should look at closely: security, permissions, migrations, breaking changes, or upgrade steps. -->
