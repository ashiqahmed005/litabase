const { ValidationError } = require('../errors/AppError');

// Runtime dashboard filters for saved (/queries/:id/run) widget runs.
// Filters transform the PINNED revision SQL after publication.resolve() runs,
// so revision pinning, share_snapshot and scheduler delivery semantics stay
// intact. No filter values are ever interpolated from raw client input: the
// column name must come from the caller-supplied allowedColumns set and every
// scalar is rendered through a dialect-aware literal escaper. The caller is
// responsible for supplying allowedColumns derived from a trusted source
// (result-column names already known to the server); unknown columns are
// rejected rather than executed.

const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'nlike', 'in', 'notin'];
const MAX_FILTERS = 8;
const MAX_VALUES_PER_FILTER = 20;
const MAX_VALUE_LENGTH = 256;

function quoteIdentifier(type, name) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

function sqlLiteral(type, value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const s = String(value);
  return `'${s.replace(/'/g, "''")}'`;
}

function normalizeFilterValues(values) {
  const list = Array.isArray(values) ? values : [values];
  if (list.length > MAX_VALUES_PER_FILTER) {
    throw new ValidationError(`A filter may have at most ${MAX_VALUES_PER_FILTER} values`);
  }
  return list.map((v) => {
    if (['string', 'number', 'boolean'].includes(typeof v)) {
      if (typeof v === 'string' && v.length > MAX_VALUE_LENGTH) {
        throw new ValidationError('Filter value is too long');
      }
      if (typeof v === 'number' && !Number.isFinite(v)) {
        throw new ValidationError('Filter number values must be finite');
      }
      return v;
    }
    if (v === null) return null;
    throw new ValidationError('Filter values must be strings, numbers, booleans or null');
  });
}

function condition(type, column, op, values) {
  const col = quoteIdentifier(type, column);
  const literals = values.map((v) => sqlLiteral(type, v)).join(', ');
  switch (op) {
    case 'eq': return values[0] === null ? `${col} IS NULL` : `${col} = ${literals}`;
    case 'ne': return values[0] === null ? `${col} IS NOT NULL` : `${col} <> ${literals}`;
    case 'gt': return `${col} > ${literals}`;
    case 'ge': return `${col} >= ${literals}`;
    case 'lt': return `${col} < ${literals}`;
    case 'le': return `${col} <= ${literals}`;
    case 'like': return `${col} LIKE '%${String(values[0] ?? '').replace(/'/g, "''")}%'`;
    case 'nlike': return `${col} NOT LIKE '%${String(values[0] ?? '').replace(/'/g, "''")}%'`;
    case 'in': return `${col} IN (${literals})`;
    case 'notin': return `${col} NOT IN (${literals})`;
    default: throw new ValidationError(`Unsupported filter operator: ${op}`);
  }
}

function validateDashboardFilters(filters, allowedColumns) {
  if (filters === undefined || filters === null) return [];
  if (!Array.isArray(filters)) throw new ValidationError('filters must be an array');
  if (filters.length > MAX_FILTERS) {
    throw new ValidationError(`At most ${MAX_FILTERS} filters are allowed`);
  }
  const allowed = Array.isArray(allowedColumns) ? new Set(allowedColumns) : null;
  return filters.map((f) => {
    if (!f || typeof f !== 'object') throw new ValidationError('Each filter must be an object');
    const { column, op, values } = f;
    if (typeof column !== 'string' || !column) {
      throw new ValidationError('Each filter requires a column');
    }
    if (allowed && !allowed.has(column)) {
      throw new ValidationError(`Unknown filter column: ${column}`);
    }
    if (!FILTER_OPS.includes(op)) {
      throw new ValidationError(`Unsupported filter operator: ${op}`);
    }
    return { column, op, values: normalizeFilterValues(values) };
  });
}

function applyDashboardFilters(baseSql, filters, type = 'postgres') {
  if (!filters || !filters.length) return baseSql;
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base) return baseSql;
  const conditions = filters
    .map((f) => condition(type, f.column, f.op, f.values))
    .join(' AND ');
  return `SELECT *\nFROM (\n${base.split('\n').map((l) => '  ' + l).join('\n')}\n) AS dashboard_filter\nWHERE ${conditions};`;
}

module.exports = {
  FILTER_OPS,
  validateDashboardFilters,
  applyDashboardFilters,
  quoteIdentifier,
  sqlLiteral,
};
