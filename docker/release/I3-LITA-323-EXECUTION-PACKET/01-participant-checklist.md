# Participant and session checklist

Complete the environment section once per build. Copy the participant section per session. Do not record names, personal email addresses, tokens, keys, or production data.

## 1. Roles and privacy setup

- [ ] Coordinator assigned: `__`
- [ ] Facilitator assigned: `__`
- [ ] Observer assigned: `__`
- [ ] Technical operator assigned: `__`
- [ ] Build authors are not facilitating their own feature when an independent facilitator is available.
- [ ] Private evidence folder created outside the repository.
- [ ] Raw notes and any recordings stay private; only redacted aggregates are attached to the ticket.
- [ ] Participant ID mapping is either unnecessary or stored privately; names never appear in files or captures.

## 2. Environment and build checklist (once per build)

### Build and host

- [ ] Trusted release bundle or CI artifact identified: `__`
- [ ] Repository commit SHA recorded: `__`
- [ ] Workflow/run URL recorded: `__`
- [ ] Architecture recorded: `__`
- [ ] Image IDs/build recorded: `__`
- [ ] Host CPU / RAM / OS / disk type recorded: `__`
- [ ] Docker Engine version recorded: `__`
- [ ] Docker Compose version recorded: `__`
- [ ] Network condition recorded: `__`
- [ ] Browser and version recorded: `__`
- [ ] Default viewport recorded: `__`

### Trial installation

- [ ] Release images are already loaded for the primary warm condition.
- [ ] Cold download/install/import/build time is recorded separately if measured.
- [ ] Trial bundle directory recorded: `__`
- [ ] Unique Compose project name recorded: `__`
- [ ] Unique host port recorded: `__`
- [ ] Clean, newly created installation with no prior trial volume.
- [ ] No pre-created authenticated browser session.
- [ ] AI provider disabled.
- [ ] SMTP disabled; no email is required or sent.
- [ ] Synthetic participant administrator account is used.
- [ ] Disposable synthetic source prepared for T2, such as a mounted SQLite file or a synthetic PostgreSQL/MySQL table.
- [ ] Synthetic fixture expected table recorded: `__`
- [ ] Expected row count recorded: `__`
- [ ] Expected metric recorded: `__`
- [ ] Synthetic viewer account prepared for T3; no pre-shared dashboard.
- [ ] Credential/bootstrap card prepared with synthetic values only.
- [ ] No real customer data, real credentials, production hostnames, or `keys.env` on the trial desktop or in captures.

## 3. Recruitment and participant roster

Recruit at least five first-time participants, including at least two non-developers (no day-to-day software development or BI work). Use a mix of SQL/BI and Docker familiarity. Replace anyone previously exposed to Litabase, the script, or the expected answers.

| ID | Eligible first-time? | Non-developer? | SQL/BI familiarity | Docker familiarity | Prior Metabase? | Assistive tech / viewport | Consent | Scheduled / order |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | |
| P2 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | |
| P3 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | |
| P4 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | |
| P5 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | |

- [ ] Non-developer count: `__ / 5` (minimum 2)
- [ ] Replaced/exposed participants: `__` (record reason without names)
- [ ] Consent obtained before notes, screen capture, or recording.
- [ ] Default is written notes only; any recording covers only the synthetic trial install.
- [ ] Participant background categories recorded, not identities.

## 4. Pre-session checklist (every session)

### Coordinator

- [ ] Participant ID assigned: `P__`
- [ ] Eligibility, first-time Litabase status, and exposure check confirmed.
- [ ] Consent confirmed and stored privately.
- [ ] Session date/time, facilitator, observer, and operator recorded.
- [ ] Run order chosen: Litabase first / Metabase first.
- [ ] Private session folder and blank scoring sheet ready.

### Technical operator

- [ ] Bundle is running the recorded build; no unrelated changes.
- [ ] Fresh test installation and empty volume confirmed.
- [ ] Warm images confirmed available for T1.
- [ ] Unique Compose project and port recorded and unused.
- [ ] AI and SMTP still disabled.
- [ ] Synthetic source and expected values verified.
- [ ] Viewer account exists and is not yet shared.
- [ ] Credential card contains only trial URL and synthetic credentials/bootstrap token.
- [ ] Browser is clean, not authenticated, and set to the recorded viewport.
- [ ] No secrets or unrelated data in the capture area.

### Facilitator and observer

- [ ] Session script open; prompts will be read verbatim.
- [ ] Stopwatch ready and zeroed.
- [ ] Scoring sheet open; T1, T2, and T3 sections separate.
- [ ] Viewer verification browser/context ready.
- [ ] Observer will verify correctness independently.
- [ ] Facilitator will not point at controls, name features, or perform actions.

## 5. Start-of-session gate

- [ ] Participant knows the product, not the participant, is being tested.
- [ ] Participant knows they may stop at any time.
- [ ] Participant knows the interface helper will not answer product questions during timed tasks.
- [ ] Only synthetic trial credentials and data are available.
- [ ] No task checklist or expected answers are visible to the participant.
- [ ] Stopwatch start condition confirmed: invoke `sh start.sh` at `T0`.
- [ ] `05:00` target and `08:00` cap understood; `T_ready`, `T_dashboard`, and time segments will be recorded.

## 6. Task checklist

### T1 — First-run sample path

- [ ] `sh start.sh` invoked at `T0` in participant presence.
- [ ] URL and credential/bootstrap card supplied when UI is ready; no control guidance.
- [ ] `T_ready` recorded.
- [ ] `T_dashboard` recorded when populated sample dashboard is visibly displayed.
- [ ] Unaided status and assistance level recorded.
- [ ] Errors, chosen path, and abandonment step/time recorded.
- [ ] Follow-ups read verbatim after the dashboard is visible; time scored separately:
  - [ ] Completed revenue identified and explanation recorded.
  - [ ] Region filter applied and observed change recorded.

### T2 — Own-data dashboard without SQL

- [ ] Fresh project or clean installation state used as specified.
- [ ] Connection card supplied with disposable credentials only.
- [ ] Correct table and expected metric verified independently.
- [ ] SQL editor use checked; any use recorded.
- [ ] Result editable status checked.
- [ ] Time, assistance level, errors, and abandonment recorded.

### T3 — Sharing and guest view

- [ ] Synthetic viewer pre-provisioned but not pre-shared.
- [ ] Shared dashboard verified in viewer context.
- [ ] Unshared project, dashboard, source, and SQL access boundary checked.
- [ ] Participant's description compared with actual access.
- [ ] Revocation behavior checked if requested by script.
- [ ] Time, assistance level, errors, and abandonment recorded.

## 7. End-of-session close-out

- [ ] Scoring sheet locked immediately after the session; no silent timing edits.
- [ ] All times rounded to the nearest second.
- [ ] Exact quote/action recorded for every level `1` or `2` assistance event.
- [ ] Correctness checked against recorded expected values.
- [ ] Debrief notes and useful anonymized quotes captured.
- [ ] Names, personal email addresses, tokens, keys, hostnames, and unintended captures removed from any shareable notes.
- [ ] Raw evidence stored privately; scoring sheet marked private until redacted.
- [ ] Session marked complete in the aggregate tracker.
- [ ] Any failure, intervention, abandonment, or unrun check listed as a gap.
