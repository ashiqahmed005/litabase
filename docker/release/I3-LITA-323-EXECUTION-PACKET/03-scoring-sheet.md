# Per-session scoring sheet

Use one copy per participant (`P1`-`P5`) and one environment manifest per build. Store only participant IDs, synthetic data, and redacted notes. Never record names, personal email addresses, tokens, keys, hostnames, or production data.

## 1. Environment manifest (complete once per build/environment)

| Field | Value |
| --- | --- |
| Trial date range | |
| Build commit SHA | |
| Release artifact / CI run URL | |
| Architecture | |
| Image IDs / build | |
| Host CPU / RAM / OS / disk | |
| Docker Engine / Compose | |
| Default browser / version / viewport | |
| Network condition | |
| Warm images loaded? | Y / N |
| Cold download/install/build time (separate) | |
| Compose project / port | |
| AI disabled? | Y / N |
| SMTP disabled? | Y / N |
| Facilitator / observer / operator | |

## 2. Participant roster (aggregate only)

| ID | First-time Litabase? | Non-developer? | SQL/BI familiarity | Docker familiarity | Prior Metabase? | Assistive tech / viewport | Consent | Replaced/exposed? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | Y / N |
| P2 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | Y / N |
| P3 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | Y / N |
| P4 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | Y / N |
| P5 | Y / N | Y / N | none / basic / regular | none / basic / regular | Y / N | | notes / recording / none | Y / N |

- Non-developer count: `__ / 5` (minimum 2)
- Replaced/exposed participants: `__` (reason only, no identities)

## 3. Session header

| Field | Value |
| --- | --- |
| Participant ID | |
| Date / start time | |
| Browser / version / viewport | |
| Session order | Litabase first / Metabase first |
| Clean installation and fresh volume? | Y / N |
| Unique Compose project / port | |
| AI / SMTP disabled? | Y / N |
| Synthetic source and expected values verified? | Y / N |
| Viewer account pre-provisioned only? | Y / N |
| Notes | |

## 4. T1 — First-run sample path (primary timed task)

**Prompt used verbatim:** "Using Litabase, set up the first administrator account with the details on this card and open the populated sample project so the sales dashboard is visible. Tell me as soon as the populated sample dashboard is on screen."

| Measure | Result | Notes / exact quote |
| --- | --- | --- |
| `T0` operator invokes `sh start.sh` | `mm:ss` | |
| `T_ready` launcher/UI ready | `mm:ss` | |
| Startup wait (`T_ready - T0`) | `mm:ss` | |
| `T_dashboard` populated sample dashboard visible | `mm:ss` | |
| Total (`T_dashboard - T0`) | `mm:ss` | |
| UI task time (`T_dashboard - T_ready`) | `mm:ss` | |
| Reached sample dashboard? | Y / N | |
| Unaided? | Y / N | assistance level `__` |
| `<= 05:00` and unaided? | Y / N | **primary target component** |
| Admin registration/bootstrap completed? | Y / N | |
| Sample path used | setup prompt / toolbar / other | |
| Follow-up: completed revenue identified correctly | Y / N | expected: `__`; observed: `__` |
| Follow-up: inclusion/exclusion explained correctly | Y / N | quote: |
| Follow-up: region filter applied correctly | Y / N | expected: `__`; observed: `__` |
| Follow-up time (after dashboard) | `mm:ss` | |
| Follow-up assistance level | 0 / 1 / 2 / 3 | |
| Abandoned? | Y / N | step: `__`; time: `__` |

### T1 intervention and friction log

| Time | Step | Participant quote/action | Facilitator response | Assistance level 0-3 | Friction code(s) |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
| | | | | | |
| | | | | | |
| | | | | | |

Correctness verification notes: `__`

## 5. T2 — Own-data dashboard without SQL (separate timed task)

**Prompt used verbatim:** "Connect this supplied read-only database, choose a table, and save a correct dashboard from it without using the SQL editor. Tell me when the saved dashboard is visible."

| Measure | Result | Notes / exact quote |
| --- | --- | --- |
| Disposable fixture / expected table | | |
| Expected row count / metric | | rows: `__`; metric: `__` |
| Project/source created | Y / N | |
| Correct table selected | Y / N | |
| Dashboard saved | Y / N | |
| Observed metric matches expected | Y / N | observed: `__` |
| SQL editor used? | Y / N | |
| Result editable? | Y / N | |
| Time from task start to verified outcome | `mm:ss` | |
| Unaided? | Y / N | assistance level `__` |
| Abandoned? | Y / N | step: `__`; time: `__` |
| Friction code(s) | | |

### T2 intervention/friction notes

| Time | Step | Quote/action | Response | Level | Code |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
| | | | | | |

Correctness verification notes: `__`

## 6. T3 — Sharing and guest view (separate timed task)

**Prompt used verbatim:** "Share this dashboard with the supplied viewer so they can see it when signed in. Then tell me what that viewer can see."

| Measure | Result | Notes / exact quote |
| --- | --- | --- |
| Viewer account pre-provisioned only | Y / N | |
| Share action completed | Y / N | shared with: `__` |
| Participant's description of viewer's access | | quote: |
| Description matches actual access? | Y / N | |
| Viewer can see intended dashboard? | Y / N | |
| Unshared project/dashboard/source blocked? | Y / N | checked: `__` |
| Revocation checked (if requested by script) | Y / N | observed: `__` |
| Time from task start to verified access | `mm:ss` | |
| Unaided? | Y / N | assistance level `__` |
| Abandoned? | Y / N | step: `__`; time: `__` |
| Friction code(s) | | |

Notes: `__`

## 7. Debrief notes

| Question | Notes / anonymized quote |
| --- | --- |
| What was easiest? | |
| What was most confusing or caused hesitation? | |
| What did you expect that did not happen? | |
| What would you change first? | |

- Participant effort/confidence (optional 1-7, record label): `__ / 7`
- Friction codes observed (`NAV`, `AUTH`, `CONCEPT`, `SOURCE`, `SCHEMA`, `DASH`, `SHARE`, `PERF`, `ERROR`, `LAYOUT`, `A11Y`, `OTHER`): `__`

## 8. Metabase comparison

- **Run order:** Litabase first / Metabase first
- **Metabase version / deployment / browser:** `__`
- **Dataset/sample setup:** `__`

| Measure | Litabase | Metabase | Notes |
| --- | --- | --- | --- |
| Warm start to populated sample dashboard | `mm:ss` | `mm:ss` | |
| Sample dashboard follow-ups correct | Y / N | Y / N | |
| Own-data dashboard without SQL | Y / N; `mm:ss` | Y / N; `mm:ss` | |
| Sharing task / guest boundary | Y / N; `mm:ss` | Y / N; `mm:ss` | |
| Correctness verified? | Y / N | Y / N | |
| Assistance events (levels 1-2) | `__` | `__` | |
| Abandonment step | `__` | `__` | |

Unavoidable product differences and task adaptations: `__`

## 9. Aggregate summary

| Participant | Non-developer? | T1 total | T1 unaided <= 05:00? | T1 follow-ups correct? | T2 complete + correct? | T2 time | T3 verified? | T3 time | Abandoned step |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Y / N | | Y / N | Y / N | Y / N | | Y / N | | |
| P2 | Y / N | | Y / N | Y / N | Y / N | | Y / N | | |
| P3 | Y / N | | Y / N | Y / N | Y / N | | Y / N | | |
| P4 | Y / N | | Y / N | Y / N | Y / N | | Y / N | | |
| P5 | Y / N | | Y / N | Y / N | Y / N | | Y / N | | |

### Gate summary

| Check | Result |
| --- | --- |
| Five first-time participants recorded | `__ / 5` |
| At least two non-developers | `__ / 5` — Y / N |
| At least four of five reached populated sample dashboard unaided in <= 5:00 | `__ / 5` — target met Y / N |
| Observed T1 median / range | `__` / `__` |
| T2 own-data success / correctness | `__ / 5` |
| T3 sharing success / boundary correctness | `__ / 5` |
| Metabase comparison completed | Y / N / partial |
| Failures, interventions, and abandonment recorded | Y / N |
| Cold download/install/build recorded separately | Y / N |
| Anonymized and redacted | Y / N |

### Recurring friction and recommendations

Rank by observed frequency and impact. Link layout, filter, formatting, refresh, drill-through, keyboard, and mobile reading-order recommendations to the evidence above.

| Rank | Friction / code | Participants affected | Evidence | Recommendation | LITA-324 theme |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | layout / filter / formatting / refresh / drill-through / keyboard / mobile / other |
| 2 | | | | | |
| 3 | | | | | |

### Close-out checklist

- [ ] All timings rounded to the nearest second and locked after the session.
- [ ] No names, personal email addresses, tokens, keys, hostnames, or real data in shareable evidence.
- [ ] Each level 1/2 assistance event has an exact quote/action.
- [ ] Correctness checks compared against recorded expected values.
- [ ] Target reported as observed, including misses and over-target successes.
- [ ] LITA-323 evidence attached; I3 linked only after build/protocol verification.
- [ ] Owner review confirms I3/I6/LITA-323 status; this sheet does not complete any ticket.
