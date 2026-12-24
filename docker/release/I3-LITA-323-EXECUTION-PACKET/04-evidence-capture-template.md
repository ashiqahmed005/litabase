# Evidence capture template

Keep raw evidence private. Attach only the redacted aggregate and approved anonymized extracts to LITA-323. Never commit participant notes, recordings, secrets, `keys.env`, rendered Compose output, or unredacted logs.

## 1. Storage layout

Use a private workspace outside the repository:

```text
private/
  run-manifest.md
  sessions/
    P1/
      raw-notes.md
      scoring-sheet.md
      captures/            # only if consent allows
    P2/ ...
    P3/ ...
    P4/ ...
    P5/ ...
shareable/
  aggregate-summary.md
  anonymized-sessions/
    P1.md
    P2.md
    P3.md
    P4.md
    P5.md
  metabase-comparison.md
  recommendations-to-lita-324.md
```

Do not store a name-to-participant-ID map in the repository. If a private map is required for consent administration, keep it outside the evidence set and delete it when no longer needed.

## 2. Raw session notes template

Copy for each participant. Keep private until redacted.

```markdown
# Raw session notes — P__

Date / start time:
Build commit SHA:
Bundle / CI run:
Browser / version / viewport:
Session order: Litabase first / Metabase first
Consent: notes / recording / none
Assistive tech or adjustments:
Facilitator / observer / operator:
Clean installation and fresh volume: Y / N
Images warm: Y / N
AI / SMTP disabled: Y / N

## Timeline

| Time | Task | Event / quote / action | Facilitator response | Level | Code |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
| | | | | | |

## Task outcomes

### T1
- T0:
- T_ready:
- T_dashboard:
- Total:
- Reached / unaided:
- Path chosen:
- Completed revenue expected / observed:
- Explanation:
- Region filter expected / observed:
- Errors:
- Abandonment step / time:

### T2
- Fixture / expected table / expected metric:
- Outcome:
- Observed metric:
- SQL editor used:
- Editable:
- Time / assistance:
- Errors:
- Abandonment step / time:

### T3
- Viewer access observed:
- Unshared resources checked:
- Participant description:
- Match: Y / N
- Revocation observed:
- Time / assistance:
- Errors:
- Abandonment step / time:

## Debrief

- Easiest:
- Most confusing / hesitation:
- Expected but did not happen:
- Change first:

## Immediate post-session notes

Technical issues or deviations (no secrets):
Observer verification notes:
Follow-up questions for coordinator:
```

## 3. Redaction and privacy checklist

Before any evidence leaves private storage:

- [ ] Remove participant names and initials.
- [ ] Remove personal email addresses and account identifiers; use synthetic IDs only.
- [ ] Remove bootstrap tokens, source passwords, API keys, session cookies, and `keys.env` values.
- [ ] Remove hostnames, IP addresses, and local filesystem paths that identify a person or machine.
- [ ] Remove rendered Compose output and production logs.
- [ ] Remove real customer data or production connection details.
- [ ] Confirm recordings/captures show only the synthetic trial installation; crop or delete unintended content.
- [ ] Confirm quotes are anonymized and do not include identifying details.
- [ ] Confirm only participant IDs `P1`-`P5` appear in shareable files.
- [ ] Re-open every shareable file after redaction and search for `@`, `token`, `password`, `key`, `http`, and local usernames.

## 4. Shareable aggregate summary template

```markdown
# LITA-323 aggregate trial evidence

Build commit SHA:
Release artifact / CI run:
Trial dates:
Participants completed: __ / 5
Non-developers: __ / 5
Replaced/exposed participants: __
Facilitator / observer / operator roles recorded: Y / N

## Gate summary

| Check | Observed result | Met? |
| --- | --- | --- |
| Five first-time participants | __ / 5 | Y / N |
| At least two non-developers | __ / 5 | Y / N |
| T1 unaided <= 05:00 | __ / 5 | Y / N |
| T1 median / range | __ / __ | — |
| T2 correct own-data dashboard | __ / 5 | Y / N |
| T3 verified sharing boundary | __ / 5 | Y / N |
| Metabase comparison | complete / partial / not run | Y / N |

## T1 timings and outcomes

| Participant | Non-dev? | Total warm | Startup wait | UI task | Unaided? | <= 05:00? | Follow-ups correct? | Assistance events | Abandoned step |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Y / N | | | | Y / N | Y / N | Y / N | | |
| P2 | Y / N | | | | Y / N | Y / N | Y / N | | |
| P3 | Y / N | | | | Y / N | Y / N | Y / N | | |
| P4 | Y / N | | | | Y / N | Y / N | Y / N | | |
| P5 | Y / N | | | | Y / N | Y / N | Y / N | | |

## T2 and T3 outcomes

| Participant | T2 correct? | T2 time | SQL editor used? | T3 verified? | T3 boundary correct? | T3 time | Abandoned step |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Y / N | | Y / N | Y / N | Y / N | | |
| P2 | Y / N | | Y / N | Y / N | Y / N | | |
| P3 | Y / N | | Y / N | Y / N | Y / N | | |
| P4 | Y / N | | Y / N | Y / N | Y / N | | |
| P5 | Y / N | | Y / N | Y / N | Y / N | | |

## Correctness evidence

| Participant | Expected completed revenue | Observed | Expected filter result | Observed | Expected T2 metric | Observed | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | | | | | | | |
| P2 | | | | | | | |
| P3 | | | | | | | |
| P4 | | | | | | | |
| P5 | | | | | | | |

## Assistance and failures

| Participant | Task | Time | Participant quote/action | Facilitator response | Level | Code |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## Recurring friction

| Rank | Code | Participants affected | Count | Evidence summary | Recommendation | LITA-324 theme |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |

## Quotes

Use anonymized quotes only; remove details that could identify a participant.

- P__: "..."
- P__: "..."

## Metabase comparison

- Version / deployment / browser:
- Dataset/sample setup:
- Run-order mix:
- Observed results:
- Unavoidable product differences:
- Conclusion and limits:

## Gaps and confidence

- Unrun or incomplete checks:
- Cold install timing recorded separately:
- Manual screen-reader or assistive-tech checks not run:
- Evidence limitations:
- Owner decisions required:
```

## 5. Recommendation handoff to LITA-324

For each proposed follow-up, record enough evidence to support prioritization without claiming unobserved findings:

| Priority | Observed friction | Evidence (participant / code / time) | Proposed change | Acceptance check to add | Deferred / reason |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

Map proposals to LITA-324 areas only when supported by evidence:

- Layout persistence
- Filter scope
- Formatting and units
- Refresh feedback and stale data
- Authorized drill-through
- Keyboard use
- Mobile reading order
- Other observed friction

## 6. Attachment and close-out gate

- [ ] Aggregate summary completed and redacted.
- [ ] Five anonymized session extracts attached or available for review.
- [ ] Correctness table populated against recorded expected values.
- [ ] Assistance log includes exact quote/action for every level 1/2 event.
- [ ] Metabase comparison attached or marked not run with reason.
- [ ] Recommendations reference observed evidence and are prioritized.
- [ ] Gaps and unverified checks listed explicitly.
- [ ] LITA-323 updated with evidence links only; I3 linked only after build/protocol verification.
- [ ] Owner review confirms I3, I6, and LITA-323 status.
