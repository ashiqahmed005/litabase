# LITA-324 · Dashboard pilot-feedback improvements

## Evidence status

LITA-323 prepared a first-time-user protocol and scoring sheet, but no participant
sessions or timings were provided to this implementation pass. This document does
not invent participant data. The issues below come from reproducing the dashboard
workflows against the code and automated tests, and they are mapped to the LITA-323
friction codes that the eventual trial should validate.

Pilot baseline: not measured. Affected workflows were traced through source and
automated editor/viewer/keyboard tests, with a production build check. No browser
or assistive-technology session was recorded for this pass.

## Prioritized observed issues → changes

| Priority | Friction code | Observed issue | Change |
| --- | --- | --- | --- |
| 1 | `AUTH`, `ERROR` | Chart drill-through opened SQL in the editor without showing the generated query first. | Drill-through now shows an expandable **Inspect filtered SQL** preview and states that opening does not run the query. **Open in Editor** is only rendered for admins/editors; viewers have no chart click handler. |
| 1 | `DASH`, `PERF` | Refresh and dashboard-filter runs only showed per-card spinners; success, skipped filters, failures and freshness were hard to tell apart. | Added a live `#dashboard-status` region that reports progress and completed refresh/filter runs, including failed and skipped-filter counts. Card footers now show `Updated <time>` with a tooltip containing the full refresh timestamp, while preserving row caps and skipped-filter notices. |
| 1 | `LAYOUT` | Resize and reorder failures rolled back state but did not tell keyboard/screen-reader users what happened. Late responses could also race a newer layout action. | Resize requests are tracked per card so stale responses cannot overwrite a newer layout or announce stale results. Resize, reorder and density changes save or restore with explicit live status messages. |
| 2 | `CONCEPT`, `SCHEMA` | The toolbar did not clearly distinguish card search from data filtering or explain which cards a data filter affects. | Toolbar controls now have visible **Cards** and **Data filter** labels, the data filter explains its query-backed scope, and the applied-filter pill reads `Data filter: …`. |
| 2 | `DASH`, `SCHEMA` | Charts had axis labels and number formats but no unit setting, so values such as revenue or percentages were ambiguous. | The widget editor now has an optional unit field for charts. Units appear in axis titles, tooltips and pie legend values, with compact formatting; existing charts without a unit keep the old output. Embed and table-draft previews use the same options, and backend validation bounds the unit to 16 characters and the supported formats. |
| 2 | `LAYOUT`, `A11Y` | Dense desktop popovers and cards were hard to operate by keyboard, and compact layouts could squeeze labels/meta. | Widget menus now support Arrow/Home/End/Escape/Tab navigation, expose `aria-expanded`/`aria-controls`, return focus to the menu button, and restore focus after rerenders. Resize handles announce current width. At phone widths the toolbar stacks, filter controls use the full width, cards reflow into one column and labels/meta wrap instead of clipping. |
| 3 | `A11Y` | Layout mode changes are visual only. | The density selector keeps its accessible label; on narrow screens the layout is fixed to one useful column and the hidden density control cannot trap focus. |

Deferred behavior: no widget-level saved-view presets, no cross-dashboard filter
favorites, and no participant timing evidence. Revisit these only if the LITA-323
trial shows first-time users still lose time on those tasks.

## Before and after workflows

### 1. Reopen a mixed dashboard after moving and resizing cards

Before: move/resize a card, reload the project/dashboard list and reopen it; the
card position persisted, but success/failure had no announced feedback and an
older layout response could win after a newer action.

After: resize/move a card; the status region announces `Card layout saved.` or
`Card order could not be saved; previous order restored.` Reload and reopen: the
saved card order, width, height, labels, unit and number format are rendered again.
On a phone viewport cards are ordered in a single readable column.

### 2. Apply a category or date filter, inspect affected widgets, clear it

Before: apply `column=value`; cards reran, but the scope and per-card outcome were
only visible by reading each card footer.

After: the toolbar states that the filter applies to query-backed charts, tables
and KPIs while notes stay unchanged. While running, the status region reports how
many query cards are updating. When finished it reports applied/skipped/failed
counts; skipped cards keep their notice and the filter pill shows the active filter.
**Clear** resets inputs, removes the pill and reruns cards to their unfiltered state.

### 3. Refresh and recover from a failed card

Before: refresh gave a card spinner and a toast, with no final aggregate outcome.

After: refresh announces `Refreshing N cards…` and then the updated/failed count.
A failed card switches to its error state and offers retry; stale or superseded card
responses are ignored and never presented as fresh. Cleanup removes `aria-busy`
whether the card succeeds, fails or is superseded.

### 4. Open authorized chart detail and compare with viewer access

Before: clicking a chart point immediately offered **Open in Editor**, including a
button whose label did not explain the generated filter.

After (editor/admin): click a point, expand **Inspect filtered SQL**, review the
`WHERE` conditions and `LIMIT 200`, then choose **Open in Editor**. The dashboard's
layout and filters remain on the page. After (viewer): charts render with no click
handler, the drill-down dialog cannot open, and there is no editor action.

### 5. Keyboard and narrow-screen use

Before: widget menus required a pointer, and menu focus was lost on rerenders.

After: focus the widget menu button, press ArrowDown to open and focus the first
action, use Arrow/Home/End to move, Escape to close and return focus, or Tab to
leave. Resize handles keep focus after arrow-key resizing. On a 360px-wide viewport
the toolbar and filters stack, card content and metadata wrap, and every card spans
the single grid column.

## Acceptance evidence

Commands run on this revision:

- `cd frontend && PATH=/home/john/.nvm/versions/node/v20.20.2/bin:$PATH npx vitest run`
  — 49 files, 536 tests passed.
- Focused rerun after the final visible-card refresh-cycle guard:
  `tests/features/widgets.test.js tests/components/WidgetGrid.test.js tests/charts.test.js tests/features/dashboard.test.js`
  — 4 files, 56 tests passed (plus 7 focused files/77 tests including embed and table-draft callers).
- `NODE_ENV= /home/john/.nvm/versions/node/v20.20.2/bin/node node_modules/jest/bin/jest.js tests/controllers/dashboardController.test.js --runInBand`
  — 29 tests passed, including invalid chart unit/format rejection.
- `npm run lint` — 0 errors (one pre-existing `no-console` warning in
  `frontend/js/framework/component.js`).
- `npm run build` — production build completed.

Not yet evidenced: first-time participant timing and task completion (LITA-323
trial has not been run), screen-reader output on a real assistive technology stack,
touch interaction on a physical device, and live permission revocation during an
open drill-through dialog. Capture these during the pilot follow-up rather than
treating the automated checks as user research.
