# Changelog

All notable changes to Litabase are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the project aims to follow [Semantic Versioning](https://semver.org/) once
tagged releases begin. Litabase has not published a tagged release yet, so
everything below is unreleased and was assembled from the merged pull requests
on `main`. Entries will be reviewed and finalized when `v0.1.0` is cut.

## [Unreleased]

### Added

- **Projects:** persistent project ownership, membership (author and reader),
  linked sources and explicit source grants; create and switch projects that hold
  several dashboards (#92, #93).
- **Project sharing:** explicit publication of reviewed project dashboards to
  project members, alongside direct dashboard grants (#97).
- **Table browser:** paged, searchable table listing for authorized sources,
  bounded table previews, and a per-source hide list for tables and columns
  (#91, #94).
- **Sample project:** open a populated sample project (an in-memory SQLite
  fixture) with reset and remove, so a new install shows a useful dashboard
  immediately (#95).
- **Table drafts:** create a private draft dashboard from a table without writing
  SQL, with idempotent creation and an editable result (#96).
- **Dashboards:** text and KPI (metric) cards (#90); page history and reusable
  chart versions with immutable revisions and restore (#103, #105);
  layout, filter and chart-interaction improvements (#106).
- **Charts:** advanced visualization types beyond bar, line, pie, scatter and
  table (#109).
- **Query builder:** calculated metrics (#73).
- **Data models:** reusable SQL datasets shared with authorized users (#68).
- **Embedding:** signed, expiring, revocable read-only dashboard embeds (#82) and a
  zero-dependency browser embedding SDK with a runnable sample host (#108).
- **Agents (MCP):** a read-only MCP server (`POST /api/mcp`) and connected-agents
  management with project-scoped, expiring agent tokens and audit events (#107).
- **Data sources:** ClickHouse alongside PostgreSQL, MySQL and SQLite, with a
  ClickHouse sample dataset and dashboard demo (#58, #85).
- **Frontend design system:** design tokens, light and dark themes, an inline SVG
  icon set, lazy-loaded theme-aware charts and accessible chart data tables (#101).
- **Operations:** setup validation and an interrupted-migration rehearsal for
  installs (#98, #99), and an internal Docker release bundle.
- **Documentation:** API and deployment reference (#74), the LITA-323 usability
  trial protocol and execution packet (#100, #102).
- **Community files:** `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  issue and pull request templates, `CODEOWNERS`, and `scripts/init-env.sh` to
  generate production secrets.

### Changed

- Query results from PostgreSQL and MySQL are bounded by response size as well as
  row count (#72).
- Mobile navigation now manages focus correctly (#83).
- Frontend lint tooling upgraded to ESLint 10 (#14).

### Fixed

- Dashboard chart footers show the returned row count instead of a misleading
  automatic sum (#87).
- Frontend artifact verification in CI no longer fails when the artifact becomes
  visible shortly after upload (#89).
- Scheduler cron test made deterministic (#84).
- Dashboard publication checks, table catalog pagination and metric formatting
  issues found during pre-release stress testing (#110).

### Security

- Connection passwords are encrypted with AES-256-GCM; production boot fails fast
  when `ENCRYPTION_KEY` or `JWT_SECRET` is missing, too short, or still set to an
  example placeholder.
- The example environment file leaves secrets blank, and `scripts/init-env.sh`
  generates random production secrets instead of shipping known values.
- Source connections must use read-only database logins.
- Rate limits cover login, query runs, metadata, alerts, embeds and MCP agent
  requests.

[Unreleased]: https://github.com/ashiqahmed005/litabase/commits/main
