# Releasing Litabase

This guide is for maintainers cutting a versioned Litabase release. For operator
upgrade and rollback steps, see [UPGRADING.md](./UPGRADING.md).

## Versioning

Litabase uses [Semantic Versioning](https://semver.org/) starting with `v0.1.0`.
Release tags have the form `vMAJOR.MINOR.PATCH`, with an optional prerelease
suffix such as `v0.1.0-rc.1`.

- The version in `backend/package.json` and `frontend/package.json` must match
  the tag, and both lockfiles must use the same root version.
- `CHANGELOG.md` must contain a dated heading for that version, for example
  `## [0.1.0] - 2026-12-26`.
- Released tags are immutable. Never move or re-tag a release; publish a new
  version for fixes instead.
- Metadata migrations are append-only. Never edit a migration after it has been
  released; add the next numbered file in `backend/src/db/migrations/` and
  register it in `backend/src/db/index.js`.

## Published artifacts

Pushing a version tag produces:

- A GitHub release with generated release notes (`.github/workflows/release.yml`).
- Backend image tags in GHCR, including the exact semver tag from
  `.github/workflows/docker.yml`.
- A CI-built internal Linux amd64 Docker bundle artifact for the merged commit
  (`docker/release/README.md`).

## Prepare the release

1. Start from an up-to-date `main` and create a release branch, for example
   `release/v0.1.0`.
2. Set the same version in both packages and lockfiles. From each package
   directory you can run `npm version <version> --no-git-tag-version`; verify the
   diff afterwards and ensure `frontend/package.json` keeps `"private": true`.
3. Move the `[Unreleased]` entries in [CHANGELOG.md](./CHANGELOG.md) under
   `## [<version>] - YYYY-MM-DD`, add the comparison/release links, and open a
   fresh `[Unreleased]` section if needed.
4. Update [UPGRADING.md](./UPGRADING.md) and
   [docker/release/README.md](./docker/release/README.md) when migrations,
   deployment paths, environment variables or upgrade behavior changed.
5. Run the checks covering the release:

   ```bash
   cd backend
   npm ci
   npm test
   npm run test:upgrade

   cd ../frontend
   npm ci
   npm test
   npm run lint
   npm run build

   cd ..
   node --test .github/scripts/verify-release.test.mjs
   node .github/scripts/verify-release.mjs v<version>
   ```

   Database integration, clean-install and Docker bundle checks run in CI as
   described in [CONTRIBUTING.md](./CONTRIBUTING.md).
6. Commit, open a pull request and wait for CI to pass before merging. Keep the
   release preparation in a normal reviewed pull request.

## Tag and publish

After the release commit is merged into `main` and CI is green:

```bash
git fetch origin
git checkout main
git pull --ff-only
git tag -a v<version> -m "Litabase v<version>"
git push origin v<version>
```

The release workflow then:

1. Verifies the tag matches both package versions and lockfiles and that
   `CHANGELOG.md` has the dated entry.
2. Runs `npm run test:upgrade` against a disposable PostgreSQL container.
3. Creates the GitHub release with generated notes. Tags containing `-` are
   marked as prereleases.

Confirm the release workflow and the Docker image workflow succeed. Smoke-test
the published artifacts you intend to advertise: pull or open the release
bundle, start it in a clean project, complete registration, preview the sample
data and open a dashboard. For the internal bundle, also follow the recovery
and rollback checks in `docker/release/README.md`.

After publishing, open a follow-up pull request adding an `[Unreleased]`
section to the changelog and choosing the next development version on `main`.

## If a release is wrong

Do not delete or rewrite published tags or release assets. Fix the issue on
`main`, add a changelog entry under a new patch version and publish the next
release. For operators affected by a migration or runtime defect, point them to
[UPGRADING.md](./UPGRADING.md) and the matching pre-upgrade backup procedure;
never suggest running an older binary against newer metadata.
