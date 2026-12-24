# I3 / LITA-323 usability trial protocol

Status: draft for owner review. Running this trial does not mark I3, I6, or LITA-323 complete.

## Purpose and gates

This protocol collects observable evidence for the shared I3 and LITA-323 gate using a clean release installation at a pinned revision.

- **I3:** Complete the demo and own-database paths, resume after restart, skip AI and SMTP, handle invalid credentials, and finish without administrator SQL. I3 retains its own acceptance decision.
- **LITA-323:** Record at least five first-time participants, including at least two non-developers. Report whether at least four of five reached a populated sample dashboard unaided in under five minutes with Docker ready and images cached. Measure own-data setup, correctness, and sharing separately. Attach anonymized observations, a Metabase comparison, and prioritized recommendations.
- **Target:** 4 of 5 participants reach a populated sample dashboard unaided in <= 5:00 from starting Compose in the warm, cached-image condition.
- **Not a benchmark:** Record observed results even when the target is missed. Do not publish the target as a measured benchmark without owner review and the complete evidence set.

## Roles

Keep roles separate where possible.

| Role | Responsibility |
| --- | --- |
| Coordinator | Recruit participants, manage consent and anonymization, keep raw evidence private. |
| Facilitator | Read the task prompts verbatim, answer only scripted clarifications, avoid helping with the product. |
| Observer | Run the timer, log assistance and abandonment, and verify task correctness independently. |
| Technical operator | Prepare the release bundle, Docker state, synthetic source, and viewer account. Do not guide the participant. |
| Participant | Use IDs `P1` through `P5`; never record names, personal email addresses, or credentials in evidence. |

Record the facilitator, observer, and technical operator names or initials in the private run manifest. Build authors should not facilitate their own feature when an independent facilitator is available.

## Participants

- Recruit at least five people who have not seen or used Litabase before, including at least two non-developers (no day-to-day software development or BI work).
- Use a mix of SQL/BI and Docker familiarity; record categories, not identities. Do not require development experience.
- Replace a participant if they were previously exposed to the Litabase UI, the trial script, or the expected answers. Record the replacement count.
- Obtain consent before any notes, screen capture, or recording. Default to written notes only. If screen recording is used, record only the synthetic trial installation and redact anything unexpected.
- Use synthetic participant accounts and synthetic data only. Do not enter real customer data, real database credentials, or production hostnames.

## Build, environment, and run manifest

Record these values once per build/environment in the scoring sheet, plus any per-session differences.

- Trusted release bundle or CI artifact, repository commit SHA, workflow/run URL, architecture, and image IDs.
- Host CPU, RAM, OS, disk type, Docker Engine version, Docker Compose version, and network conditions.
- Browser and version, viewport, and any assistive technology declared by the participant.
- Trial project name, host port, bundle directory, and start time. Use a unique Compose project name and port for each run; never reuse or delete unrelated Litabase data.
- Warm condition for the primary target: Docker is running and release images are already loaded. Cold download, Docker installation, image import, and build time must be recorded separately and must not be mixed into the warm result.
- Start from a clean, newly created release bundle and fresh test installation with no prior trial volume. Do not pre-create an authenticated browser session.
- Disable AI and SMTP; the trial uses no AI provider and sends no email.
- For the own-data task, provide a disposable read-only synthetic source, such as a mounted SQLite file or a local synthetic PostgreSQL/MySQL table. Record the expected table, row count, and metric before the session. Do not use customer data.
- The operator may provide the generated bootstrap token or disposable source credentials on a physical card as environment information. Never capture the token, `keys.env`, rendered Compose output, or credentials in notes or recordings. Supplying a credential is not product guidance.

## Timing rules

Use one stopwatch per session. Record `mm:ss` to the nearest second.

- **Warm start total:** `T0` is when the operator invokes `sh start.sh`. `T_ready` is when the launcher reports readiness/UI is reachable. `T_dashboard` is when the populated sample dashboard is visibly displayed. Total is `T_dashboard - T0`; also record `T_ready - T0` (startup wait) and `T_dashboard - T_ready` (UI task time).
- **Unaided:** The participant completes the acceptance outcome with assistance level `0`. Environment credentials and one verbatim repetition of the task prompt do not count as assistance. Any product hint, pointer, or operator action is level `1` or higher.
- **Product guidance:** Do not explain where a control is, correct a wrong table, or complete a click. Reply neutrally if asked for help. Record the exact question and response.
- **Time limits:** Record the primary target as met only when the populated dashboard is reached unaided at or before `05:00`. Continue observing to `08:00` if the participant is willing; record `> 05:00` successes and failures separately. Stop on request or at `08:00`.
- **Own-data and sharing:** Time separately from the first action in the task to the verified outcome. Use the same eight-minute cap unless the owner extends it; record partial completion and abandonment step.

## Procedure

### 1. Preflight (not timed)

1. Confirm the bundle, clean installation, synthetic data, expected values, warm images, and unique project/port.
2. Verify the trial machine and browser settings; open no authenticated product session.
3. Prepare the participant card with only synthetic account details, the URL, and the bootstrap token/credentials needed for the task.
4. Confirm AI and SMTP are disabled and no real data is present.

### 2. Welcome and background (not timed)

Read the participant scripts below. Confirm they are new to Litabase, explain that the product is being tested rather than the participant, and ask them to think aloud only if comfortable. Record background categories and prior Metabase or BI experience. Do not show the task checklist or expected answers.

### 3. T1 — First-run sample path (primary timed task)

Precondition: Docker is ready, images are cached, and the clean release bundle exists but is not running.

The operator runs `sh start.sh` at `T0` in the participant's presence and gives the participant the URL and synthetic account/bootstrap card when the UI is ready. Do not point to controls.

Read verbatim:

> "Using Litabase, set up the first administrator account with the details on this card and open the populated sample project so the sales dashboard is visible. Tell me as soon as the populated sample dashboard is on screen."

Record `T0`, `T_ready`, `T_dashboard`, total time, the path the participant chose, and any errors. After the populated dashboard is visible, continue with these follow-up questions without changing the start-to-dashboard time:

> "Find completed revenue and tell me what it includes or excludes."
>
> "Filter the dashboard by one region and tell me what changed."

Score the follow-up separately for correctness, assistance, and time. Record the exact metric shown, the explanation, and the filter result. A participant who reaches the dashboard but cannot answer the follow-up still counts as reaching the dashboard; report the separate correctness gap.

### 4. T2 — Own-data dashboard without SQL (separate timed task)

Use a fresh project or fresh clean installation and the disposable synthetic source prepared for this run. Provide only the connection card and expected task.

Read verbatim:

> "Connect this supplied read-only database, choose a table, and save a correct dashboard from it without using the SQL editor. Tell me when the saved dashboard is visible."

Score: project/source created, correct table selected, dashboard saved, correct expected metric, no SQL editor used, time, assistance, errors, and whether the result is editable and correct. Do not count fixing the participant's incorrect table as a pass; record the intervention and outcome.

### 5. T3 — Sharing (separate timed task)

Pre-provision a synthetic viewer account only if needed for access verification. Do not pre-share the dashboard.

Read verbatim:

> "Share this dashboard with the supplied viewer so they can see it when signed in. Then tell me what that viewer can see."

The observer verifies the viewer's actual access in a separate browser context and checks that an unshared project, dashboard, source, or SQL view is not exposed. Record the participant's description versus observed access, time, assistance, revocation behavior if asked to revoke, and access failures.

### 6. Debrief (not timed)

Ask:

- What was easiest?
- What was most confusing or caused hesitation?
- What did you expect to happen that did not?
- What would you change first?

Record verbatim quotes only when useful and anonymized. Map friction to the codes in the scoring sheet.

### 7. Metabase comparison

Run an equivalent warm comparison under the same host/hardware, cached images, synthetic dataset, facilitator script, and assistance rules. Record the Metabase version, deployment method, dataset/sample setup, browser, and any unavoidable product differences. Compare the sample-dashboard path first, then the own-data path if Metabase can perform it without custom SQL. If scheduling allows, alternate which product runs first across participants to reduce order bias; record the order. Do not edit the Metabase installation to make the task artificially similar beyond loading the same synthetic data and pre-provisioning equivalent accounts.

### 8. Close-out

1. Lock the session sheet immediately after the session; do not silently rewrite timings.
2. Redact names, email addresses, tokens, keys, hostnames, and unintended captures.
3. Store raw notes privately; attach only anonymized evidence to the ticket.
4. Aggregate all five sessions and check whether at least two participants were non-developers and at least four of five reached the populated sample dashboard unaided in <= 5:00.
5. Attach observations, separate own-data/correctness/sharing results, the Metabase comparison, and prioritized recommendations to LITA-323. Link qualifying evidence to I3 only after checking the build and protocol. I3 retains its own acceptance decision.

## Scripted participant introduction and help response

Use neutral wording consistently.

Introduction:

> "We are testing whether the first-run experience is clear, not testing you. Please use the product as you normally would. I cannot help with the interface during the timed task, but you can stop at any time. You can tell me what you are thinking, or work silently."

If asked for product help:

> "I cannot help with the interface during this task. Please continue if you can, or tell me if you want to stop."

Repeat the task prompt once verbatim if the participant did not hear it. Any additional explanation, pointer, or action is assistance and must be recorded.

## Assistance levels

| Level | Definition | Counts as unaided? |
| --- | --- | --- |
| 0 | No product help; environment credentials and required task prompt only. | Yes |
| 1 | Neutral cue or confirmation without telling where to click. | No |
| 2 | Direct instruction, pointing, or operator action. | No |
| 3 | Participant abandons or the session times out. | No |

Record the exact prompt and response for every level 1 or 2 event in the intervention log.

## Scoring definitions

- **Reach sample dashboard:** the populated sample sales dashboard is visibly displayed. Record the total warm time from `T0` and whether it was unaided and <= `05:00`.
- **Correctness:** the observed metric, explanation, and filtered result match the synthetic fixture or the dashboard definition visible to the participant. Record expected and observed values.
- **Own-data completion:** the saved dashboard shows the expected metric from the supplied synthetic source without SQL editor use.
- **Sharing completion:** the viewer can access only the intended shared view and the participant accurately describes that boundary.
- **Abandonment:** record the step, elapsed time, participant quote, and whether they were willing to continue after the target time.

## Friction codes

Use one or more codes per observation: `NAV` (navigation/labels), `AUTH` (registration/bootstrap), `CONCEPT` (project/sample concept), `SOURCE` (connection/credentials), `SCHEMA` (table/column selection), `DASH` (dashboard/chart/filter), `SHARE` (permissions/guest view), `PERF` (startup/loading), `ERROR` (error or recovery), `LAYOUT` (visual hierarchy/responsive), `A11Y` (keyboard/screen-reader/contrast), `OTHER`.

## Evidence and privacy

- Keep the run manifest, detailed sheets, and aggregate summary together in a private workspace.
- Do not commit participant notes, recordings, real data, secrets, `keys.env`, rendered Compose output, or unredacted logs to the repository or public issue.
- Use participant IDs, synthetic email addresses, and synthetic data only.
- Retain raw notes only as long as needed for the trial review; keep anonymized aggregates with the ticket evidence.
- Report unrun or incomplete checks as gaps, not passes.
