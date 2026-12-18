const { ValidationError } = require('../errors/AppError');

// Runtime dashboard filters for saved (/queries/:id/run) widget runs.
// Filters transform the PINNED revision SQL after publication.resolve() runs,
// so revision pinning, share_snapshot and scheduler delivery semantics stay
// intact. Filter columns are checked against the exact pinned query's result
// columns before applying them. Identifiers are quoted and scalar values are
// passed separately through dialect-specific driver placeholders.

const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'nlike', 'in', 'notin'];
const MAX_FILTERS = 8;
const MAX_VALUES_PER_FILTER = 20;
const MAX_VALUE_LENGTH = 256;

function quoteIdentifier(type, name) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

function normalizeFilterValues(values) {
  const list = Array.isArray(values) ? values : [values];
  if (!list.length) throw new ValidationError('A filter requires at least one value');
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

function condition(type, column, op, values, startIndex) {
  const col = quoteIdentifier(type, column);
  const nonNullValues = values.filter(v => v !== null);
  const hasNull = nonNullValues.length !== values.length;
  const placeholders = nonNullValues.map((_, index) => type === 'postgres'
    ? `$${startIndex + index}`
    : '?');
  const bindValues = [...nonNullValues];
  const params = placeholders.join(', ');
  const membership = (negative) => {
    if (!nonNullValues.length) return hasNull ? `${col} IS ${negative ? 'NOT ' : ''}NULL` : null;
    const comparison = `${col} ${negative ? 'NOT IN' : 'IN'} (${params})`;
    if (!hasNull) return comparison;
    return negative
      ? `(${comparison} AND ${col} IS NOT NULL)`
      : `(${comparison} OR ${col} IS NULL)`;
  };
  switch (op) {
    case 'eq':
      if (values.length > 1) return { sql: membership(false), values: bindValues };
      return hasNull
        ? { sql: `${col} IS NULL`, values: [] }
        : { sql: `${col} = ${placeholders[0]}`, values: bindValues };
    case 'ne':
      if (values.length > 1) return { sql: membership(true), values: bindValues };
      return hasNull
        ? { sql: `${col} IS NOT NULL`, values: [] }
        : { sql: `${col} <> ${placeholders[0]}`, values: bindValues };
    case 'gt': return { sql: `${col} > ${placeholders[0]}`, values: bindValues };
    case 'ge': return { sql: `${col} >= ${placeholders[0]}`, values: bindValues };
    case 'lt': return { sql: `${col} < ${placeholders[0]}`, values: bindValues };
    case 'le': return { sql: `${col} <= ${placeholders[0]}`, values: bindValues };
    case 'like': return { sql: `${col} LIKE ${type === 'postgres' ? `$${startIndex}` : '?'}`, values: [`%${String(values[0] ?? '')}%`] };
    case 'nlike': return { sql: `${col} NOT LIKE ${type === 'postgres' ? `$${startIndex}` : '?'}`, values: [`%${String(values[0] ?? '')}%`] };
    case 'in': return { sql: membership(false), values: bindValues };
    case 'notin': return { sql: membership(true), values: bindValues };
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
    const normalizedValues = normalizeFilterValues(values);
    if (['gt', 'ge', 'lt', 'le', 'like', 'nlike'].includes(op)
      && (normalizedValues.length !== 1 || normalizedValues[0] === null)) {
      throw new ValidationError(`${op} filters require exactly one non-null value`);
    }
    return { column, op, values: normalizedValues };
  });
}

function applyDashboardFilters(baseSql, filters, type = 'postgres') {
  if (!filters || !filters.length) return { sql: baseSql, values: [] };
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base) return { sql: baseSql, values: [] };
  const conditions = [];
  const values = [];
  for (const filter of filters) {
    const predicate = condition(type, filter.column, filter.op, filter.values, values.length + 1);
    conditions.push(predicate.sql);
    values.push(...predicate.values);
  }
  return {
    sql: `SELECT *\nFROM (\n${base.split('\n').map((l) => '  ' + l).join('\n')}\n) AS dashboard_filter\nWHERE ${conditions.join(' AND ')};`,
    values,
  };
}

function dashboardColumnsSql(baseSql) {
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base) return baseSql;
  return `SELECT *\nFROM (\n${base.split('\n').map((l) => '  ' + l).join('\n')}\n) AS dashboard_filter\nWHERE 1 = 0;`;
}

module.exports = {
  FILTER_OPS,
  validateDashboardFilters,
  applyDashboardFilters,
  dashboardColumnsSql,
  quoteIdentifier,
};
