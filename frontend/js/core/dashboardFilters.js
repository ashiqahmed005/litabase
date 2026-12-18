// ===== Dashboard Filters (pure) =====
// Client-side model for LITA-202 dashboard filters. A filter is applied at
// runtime to pinned widget SQL on the server (see backend
// services/dashboardFilters.js); this module only shapes the payload and the
// toolbar state so it stays unit-testable without the DOM.

const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'nlike', 'in', 'notin'];
const MAX_FILTERS = 8;

/** Normalizes the toolbar value into the API payload: always an array of {column, op, values[]}. */
export function normalizeDashboardFilters(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((f) => {
      if (!f || typeof f !== 'object') return null;
      const column = typeof f.column === 'string' ? f.column.trim() : '';
      const op = typeof f.op === 'string' ? f.op.trim().toLowerCase() : '';
      if (!column || !FILTER_OPS.includes(op)) return null;
      const rawValues = Array.isArray(f.values) ? f.values : [f.values];
      const values = rawValues
        .map((v) => (typeof v === 'string' ? v.trim() : v))
        .filter((v) => v !== '' && v !== undefined);
      if (!values.length) return null;
      return { column, op, values };
    })
    .filter(Boolean)
    .slice(0, MAX_FILTERS);
}

/** Human-readable active-filter summary for the toolbar pill. */
export function describeDashboardFilters(filters) {
  const list = normalizeDashboardFilters(filters);
  if (!list.length) return '';
  return list
    .map((f) => `${f.column} ${f.op} ${f.values.join(', ')}`)
    .join(' · ');
}

/** Parses a "column=value, column2=a|b" shorthand into filters (empty = no filters). */
export function parseDashboardFilterInput(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  return normalizeDashboardFilters(raw.split(',').map((part) => {
    const eq = part.indexOf('=');
    if (eq < 0) return null;
    const column = part.slice(0, eq).trim();
    const valuePart = part.slice(eq + 1).trim();
    if (!column || !valuePart) return null;
    const values = valuePart.includes('|') ? valuePart.split('|') : [valuePart];
    return { column, op: 'eq', values };
  }).filter(Boolean));
}
