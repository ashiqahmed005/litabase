# Facilitation session script

Read participant-facing text verbatim. Do not improvise product guidance. Use one stopwatch per session and log any deviation.

## Before the participant joins

- Confirm the checklist in [01-participant-checklist.md](./01-participant-checklist.md).
- Confirm the clean bundle is not running, images are cached, AI/SMTP are disabled, and the synthetic source/viewer account are ready.
- Keep the participant card, stopwatch, blank scoring sheet, and private notes ready.
- Do not show task checklists or expected answers.

## Welcome and introduction (not timed)

Read:

> "We are testing whether the first-run experience is clear, not testing you. Please use the product as you normally would. I cannot help with the interface during the timed task, but you can stop at any time. You can tell me what you are thinking, or work silently."

Then ask and record background categories only:

- "Have you used Litabase before?"
- "How familiar are you with SQL or BI tools?"
- "How familiar are you with Docker?"
- "Have you used Metabase before?"
- "Do you need any assistive technology or viewport adjustment for the session?"

## Standard help response

If asked for product help during a timed task, read:

> "I cannot help with the interface during this task. Please continue if you can, or tell me if you want to stop."

If the participant did not hear the task prompt, repeat it **once** verbatim. Any additional explanation, pointer, confirmation, or operator action is assistance and must be recorded.

## T1 — First-run sample path

### Setup

1. Confirm the participant is ready.
2. The technical operator runs `sh start.sh` at `T0` in the participant's presence.
3. Record `T0`. When the launcher reports readiness/UI is reachable, record `T_ready`.
4. Give the participant the URL and synthetic credential/bootstrap card. Supplying environment credentials is not product guidance.
5. Do not point to controls.

### Prompt (read verbatim)

> "Using Litabase, set up the first administrator account with the details on this card and open the populated sample project so the sales dashboard is visible. Tell me as soon as the populated sample dashboard is on screen."

### Timing and observation

- Record `T_dashboard` when the populated sample dashboard is visibly displayed.
- Total warm time is `T_dashboard - T0`; startup wait is `T_ready - T0`; UI task time is `T_dashboard - T_ready`.
- Continue to `08:00` only if the participant is willing. Stop on request or at `08:00`.
- Record the path chosen, errors, assistance level, and abandonment step/time.
- Score `<= 05:00` as met only when the dashboard is reached unaided (assistance level `0`).

### Follow-ups (after T1 timing stops; score separately)

Read verbatim:

> "Find completed revenue and tell me what it includes or excludes."

Record the exact metric shown and the participant's explanation.

Read verbatim:

> "Filter the dashboard by one region and tell me what changed."

Record the selected region, expected change, observed change, time after the dashboard, and assistance level. A participant who reaches the dashboard but fails a follow-up still counts for T1; record the correctness gap separately.

## T2 — Own-data dashboard without SQL

Use a fresh project or clean installation as specified, with the disposable synthetic source and connection card.

Read verbatim:

> "Connect this supplied read-only database, choose a table, and save a correct dashboard from it without using the SQL editor. Tell me when the saved dashboard is visible."

Record:

- Project/source creation.
- Selected table and expected table.
- Dashboard saved state.
- Observed metric versus expected metric.
- Whether the SQL editor was used.
- Whether the result is editable.
- Time from task start to verified outcome, assistance level, errors, and abandonment.
- Do not change an incorrect table for the participant and count it as a pass; log the intervention and outcome.

Timing cap is `08:00` unless the owner extends it. Record partial completion and abandonment step.

## T3 — Sharing and guest view

Pre-provision the synthetic viewer account only. Do not pre-share the dashboard.

Read verbatim:

> "Share this dashboard with the supplied viewer so they can see it when signed in. Then tell me what that viewer can see."

The observer checks the viewer's actual access in a separate browser context and verifies that unshared project, dashboard, source, or SQL view is not exposed. Record:

- Share action and target.
- Participant's description of viewer access.
- Whether description matches observed access.
- Viewer can see intended dashboard.
- Unshared resources blocked.
- Revocation result if requested by script.
- Time from task start to verified access, assistance level, errors, and abandonment.

## Debrief (not timed)

Ask:

- "What was easiest?"
- "What was most confusing or caused hesitation?"
- "What did you expect to happen that did not?"
- "What would you change first?"

Record useful verbatim quotes only when anonymized. Map friction to codes: `NAV`, `AUTH`, `CONCEPT`, `SOURCE`, `SCHEMA`, `DASH`, `SHARE`, `PERF`, `ERROR`, `LAYOUT`, `A11Y`, `OTHER`.

Optional: record participant effort/confidence on a labeled 1-7 scale without treating it as a pass/fail gate.

## Close

Read:

> "Thank you. That is the end of the tasks."

Then:

- Lock the scoring sheet immediately; do not silently rewrite timings.
- Move notes and any recording to private storage.
- Confirm all credentials, secrets, and personal data are excluded from shareable notes.
- Note any technical issue, incomplete task, or deviation from the script.

## Metabase comparison

Run the equivalent Litabase task path in Metabase under the same host/hardware, cached-image condition, synthetic dataset, facilitator wording where applicable, and assistance rules.

Access it:

- Record the Metabase version, deployment method, dataset/sample setup, browser, and any unavoidable product differences.
- Compare the sample-dashboard path first, then the own-data path if Metabase can perform it without custom SQL.
- Alternate which product runs first across participants where scheduling allows and record the order.
- Do not edit Metabase to make it artificially similar beyond loading the same synthetic data and pre-provisioning equivalent accounts.
- Record observed results and product differences; do not reinterpret a Litabase miss as a pass because Metabase behaved differently.
