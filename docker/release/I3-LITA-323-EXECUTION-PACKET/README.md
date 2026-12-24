# I3 / LITA-323 trial execution packet

Operational packet for running the five-participant Litabase usability trial. Use it with the merged [LITA-323 usability protocol](../I3-LITA-323-USABILITY-PROTOCOL.md) and [scoring sheet](../I3-LITA-323-SCORING-SHEET.md).

Running this trial does not mark I3, I6, or LITA-323 complete. Record observed results even when the target is missed.

## Gate target

- Five first-time participants (`P1`-`P5`), including at least two non-developers.
- At least four of five reach the populated sample sales dashboard unaided at or before `05:00` from `sh start.sh` in the warm, cached-image condition.
- Measure own-data setup, correctness, and sharing separately.
- Complete the Metabase comparison under equivalent conditions.

## Packet contents

| File | Use |
| --- | --- |
| [01-participant-checklist.md](./01-participant-checklist.md) | Recruitment, preflight, session setup, and close-out checks. |
| [02-session-script.md](./02-session-script.md) | Verbatim welcome, task prompts, follow-ups, help response, and debrief. |
| [03-scoring-sheet.md](./03-scoring-sheet.md) | Per-session measurements and aggregate gate summary. |
| [04-evidence-capture-template.md](./04-evidence-capture-template.md) | Private raw notes, redaction checks, and shareable aggregate template. |

## Session run order

1. **Prepare once per build:** complete the run manifest, prepare a clean release bundle at a pinned revision, cache images, disable AI and SMTP, and record expected correctness values for the synthetic fixture.
2. **Recruit and schedule:** assign `P1`-`P5`, confirm eligibility and consent, and alternate Litabase/Metabase run order where practical.
3. **Preflight each session:** verify fresh volume, unique Compose project and port, synthetic accounts, credential card, clean browser, and private evidence folder.
4. **Facilitate:** read the welcome and task prompts verbatim, keep the stopwatch running, log interventions, and do not help with the interface.
5. **Verify outcomes:** independently check the sample dashboard follow-ups, own-data metric, and viewer access boundary.
6. **Capture and lock:** lock the session sheet immediately, record debrief quotes, and move raw evidence to private storage.
7. **Compare with Metabase:** run the equivalent warm comparison and record product differences.
8. **Redact and aggregate:** remove names, personal email addresses, tokens, keys, hostnames, and unintended captures; attach only anonymized evidence to LITA-323.

## Non-negotiable rules

- Use participant IDs, synthetic email addresses, synthetic data, and disposable source credentials only.
- Never commit participant notes, recordings, secrets, `keys.env`, rendered Compose output, or unredacted logs.
- The operator may provide environment credentials on a card; that is not product guidance.
- `T0` is when the operator invokes `sh start.sh`; `T_dashboard` is when the populated sample dashboard is visibly displayed.
- Assistance level `0` is required for an unaided result. Record the exact question, response, and action for every level `1` or `2` event.
- Record warm and cold timings separately. Do not include Docker installation, image download, or image import in the primary warm timing.
- Stop on participant request or at `08:00`; continue past `05:00` to `08:00` only with participant willingness.
- The participant may stop at any time. Report abandonment and incomplete checks as observed gaps, not passes.
- I3 retains its own acceptance decision after the trial evidence is reviewed.

## Minimum evidence to attach to LITA-323

- Completed [04-evidence-capture-template.md](./04-evidence-capture-template.md) aggregate summary.
- Anonymized per-session scoring sheets for `P1`-`P5`.
- Correctness evidence against recorded expected values.
- Assistance and abandonment log.
- Metabase comparison or a documented reason it was not completed.
- Prioritized recommendations mapped to friction codes and, when relevant, LITA-324 themes: layout persistence, filter scope, formatting, refresh feedback, authorized drill-through, keyboard use, and mobile reading order.
