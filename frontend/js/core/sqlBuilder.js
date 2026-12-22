// ===== SQL Builder (pure) =====
// Dialect-aware SELECT generation for the visual query builder.
// No DOM/service imports — pure functions so it is unit-testable.
// Quoting rules mirror the ones used across the frontend (editor.js).
import { collectMetricReferences, compileMetricExpression, parseMetricExpression } from './metricExpression.js';

export function quoteIdentifier(type, name) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function tableRef(connection, table) {
  if (connection.type === 'mysql') return quoteIdentifier('mysql', table.name);
  if (connection.type === 'sqlite') return quoteIdentifier('sqlite', table.name);
  if (connection.type === 'duckdb') {
    const schema = table.schema || 'main';
    return `${quoteIdentifier('duckdb', schema)}.${quoteIdentifier('duckdb', table.name)}`;
  }
  const schema = table.schema || (connection.type === 'clickhouse' ? (connection.database_name || 'default') : 'public');
  return `${quoteIdentifier('postgres', schema)}.${quoteIdentifier('postgres', table.name)}`;
}

export function sqlLiteral(value) {
  const s = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

export function literalList(raw) {
  return String(raw)
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(sqlLiteral)
    .join(', ');
}

export function likePattern(value) {
  const s = String(value).trim();
  if (s.includes('%')) return `'${s.replace(/'/g, "''")}'`;
  return `'%${s.replace(/'/g, "''")}%'`;
}

export function aggAlias(fn, col) {
  const name = _columnName(col);
  return `${String(fn).toLowerCase()}_${name === '*' ? 'all' : String(name).toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
}

export function aggregateAliasList(aggregates = []) {
  const used = new Set();
  return aggregates.map(aggregate => {
    let alias = aggAlias(aggregate.fn, aggregate.col);
    while (used.has(alias)) alias += '_x';
    used.add(alias);
    return alias;
  });
}

function _betweenBounds(raw) {
  const parts = String(raw)
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(sqlLiteral);
  if (parts.length < 2) return null;
  return `${parts[0]} AND ${parts[1]}`;
}

function _condition(type, f) {
  const col = _columnRef(type, f.col);
  const hasValue = String(f.value ?? '').trim() !== '';
  switch (f.op) {
    case 'eq':        return hasValue ? `${col} = ${sqlLiteral(f.value)}` : null;
    case 'ne':        return hasValue ? `${col} <> ${sqlLiteral(f.value)}` : null;
    case 'gt':        return hasValue ? `${col} > ${sqlLiteral(f.value)}` : null;
    case 'ge':        return hasValue ? `${col} >= ${sqlLiteral(f.value)}` : null;
    case 'lt':        return hasValue ? `${col} < ${sqlLiteral(f.value)}` : null;
    case 'le':        return hasValue ? `${col} <= ${sqlLiteral(f.value)}` : null;
    case 'like':      return hasValue ? `${col} LIKE ${likePattern(f.value)}` : null;
    case 'nlike':     return hasValue ? `${col} NOT LIKE ${likePattern(f.value)}` : null;
    case 'in':        return hasValue ? `${col} IN (${literalList(f.value)})` : null;
    case 'notin':     return hasValue ? `${col} NOT IN (${literalList(f.value)})` : null;
    case 'isnull':    return `${col} IS NULL`;
    case 'isnotnull': return `${col} IS NOT NULL`;
    case 'between': {
      if (!hasValue) return null;
      const bounds = _betweenBounds(f.value);
      return bounds ? `${col} BETWEEN ${bounds}` : null;
    }
    default:          return null;
  }
}

function _columnRef(type, column) {
  if (column && typeof column === 'object' && column.name) {
    return column.table
      ? `${quoteIdentifier(type, column.table)}.${quoteIdentifier(type, column.name)}`
      : quoteIdentifier(type, column.name);
  }
  return quoteIdentifier(type, String(column ?? ''));
}

function _columnName(column) {
  if (column && typeof column === 'object') return column.name;
  return String(column ?? '').replace(/^(base|joined):/, '');
}

/**
 * Generates a SELECT with an optional single-table join.
 * @param {object} p
 * @param {string} p.connectionType  'postgres' | 'mysql' | 'sqlite' | 'clickhouse' | 'duckdb'
 * @param {string} [p.schema]
 * @param {string} p.tableName
 * @param {Array<{name:string}>} [p.columns]  known column metadata (empty = unvalidated)
 * @param {object} p.state
 * @param {string[]} [p.state.selectedColumns]   empty = SELECT *
 * @param {boolean} [p.state.distinct]
 * @param {'AND'|'OR'} [p.state.conjunction]
 * @param {Array<{col:string,op:string,value?:string}>} [p.state.filters]
 * @param {Array<{fn:string,col:string}>} [p.state.aggregates]  col may be '*'
 * @param {{type:'INNER'|'LEFT',schema?:string,tableName:string,leftColumn:string,rightColumn:string}} [p.state.join]
 * @param {Array<{fn:string,col:string,op:string,value?:string}>} [p.state.having]
 * @param {string[]} [p.state.groupBy]
 * @param {Array<{col:string,dir:'asc'|'desc'}>} [p.state.orderBy]
 * @param {string|number} [p.state.limit]
 * @returns {{sql:string, notes:string[]}}
 */
export function generateSelect({ connectionType, schema, tableName, columns = [], state }) {
  const type = connectionType || 'postgres';
  const notes = [];
  const errors = [];
  const known = new Set(columns.map(c => c.name));
  const requestedJoin = state.join?.tableName ? state.join : null;
  const join = requestedJoin?.leftColumn && requestedJoin?.rightColumn ? requestedJoin : null;
  if (requestedJoin && !join) notes.push('-- choose both columns for the join');
  const joinedKnown = new Set((join?.columns || []).map(c => c.name));
  const columnName = column => column && typeof column === 'object'
    ? column.name
    : (join ? String(column ?? '').replace(/^(base|joined):/, '') : String(column ?? ''));
  const columnSource = column => column && typeof column === 'object'
    ? (column.table || 'base')
    : (join && String(column ?? '').startsWith('joined:') ? 'joined' : 'base');
  const columnRef = column => {
    if (column && typeof column === 'object') return _columnRef(type, column);
    const qualified = join && String(column ?? '').match(/^(base|joined):(.*)$/);
    if (qualified) return _columnRef(type, { table: qualified[1], name: qualified[2] });
    if (join) return _columnRef(type, { table: 'base', name: String(column ?? '') });
    return _columnRef(type, column);
  };

  const table = { schema, name: tableName };
  if (!tableName) return { sql: '', notes: ['Pick a connection and table to start building.'], errors };

  const selectedColumns = state.selectedColumns || [];
  const selectCols = selectedColumns.length
    ? selectedColumns.map(columnRef)
    : ['*'];

  const validAggregates = (state.aggregates || [])
    .filter(a => {
      const fn = String(a.fn || '').toUpperCase();
      if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(fn)) {
        notes.push(`-- skipped unsupported aggregate ${a.fn}`);
        return false;
      }
      if (a.col === '*') {
        if (fn !== 'COUNT') { notes.push(`-- skipped ${fn}(*) — only COUNT supports all rows`); return false; }
        return true;
      }
      const col = columnName(a.col);
      const sourceKnown = columnSource(a.col) === 'joined' ? joinedKnown : known;
      if ((sourceKnown.size || columns.length) && !sourceKnown.has(col)) { notes.push(`-- skipped ${a.fn} on unknown column ${col}`); return false; }
      return true;
    });
  const aggregateAliases = aggregateAliasList(validAggregates.map(aggregate => ({
    ...aggregate,
    col: aggregate.col === '*' ? '*' : { name: columnName(aggregate.col) },
  })));
  const aggregateExpressions = new Map();
  const numericAggregateRefs = new Set();
  const aggSelects = validAggregates.map((a, index) => {
      const inner = a.col === '*' ? '*' : columnRef(a.col);
      const alias = aggregateAliases[index];
      const fn = String(a.fn).toUpperCase();
      const expression = `${fn}(${inner})`;
      const reference = a.metricRef || `agg_${index + 1}`;
      aggregateExpressions.set(reference, expression);
      const field = a.col === '*' ? null
        : (columnSource(a.col) === 'joined' ? (join?.columns || []) : columns)
          .find(column => column.name === columnName(a.col));
      if (fn === 'COUNT' || field?.normalized_type === 'number') numericAggregateRefs.add(reference);
      return `${expression} AS ${quoteIdentifier(type, alias)}`;
    });

  const groupCols = (state.groupBy && state.groupBy.length)
    ? state.groupBy
    : ((state.aggregates || []).length ? selectedColumns : []);

  const metricDefinitions = state.calculatedMetrics || [];
  if (metricDefinitions.length > 8) errors.push('Add no more than 8 calculated metrics to one query.');
  const outputNames = new Set([
    ...aggregateAliases,
    ...groupCols.map(column => columnName(column)),
  ].map(name => String(name).toLowerCase()));
  const metricAliases = new Set();
  const metricAliasNames = new Set();
  const calculatedMetricSelects = [];
  metricDefinitions.forEach((metric, index) => {
    const alias = String(metric.alias || '').trim();
    const formula = String(metric.expression || '');
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(alias)) {
      errors.push(`Calculated metric ${index + 1}: use an alias of 1–63 letters, digits, or underscores, starting with a letter or underscore.`);
      return;
    }
    const foldedAlias = alias.toLowerCase();
    if (outputNames.has(foldedAlias) || metricAliases.has(foldedAlias)) {
      errors.push(`Calculated metric ${alias}: alias conflicts with another result column.`);
      return;
    }
    if (!validAggregates.length) {
      errors.push(`Calculated metric ${alias}: add an aggregate first.`);
      return;
    }
    try {
      const expression = parseMetricExpression(formula, aggregateExpressions.keys());
      const references = collectMetricReferences(expression);
      if (!references.size) throw new Error('Formula must use at least one selected aggregate.');
      const nonNumeric = [...references].filter(reference => !numericAggregateRefs.has(reference));
      if (nonNumeric.length) throw new Error(`Only numeric aggregates can be used (${nonNumeric.join(', ')} are not numeric).`);
      const sqlExpression = compileMetricExpression(expression, aggregateExpressions, type);
      calculatedMetricSelects.push(`${sqlExpression} AS ${quoteIdentifier(type, alias)}`);
      metricAliases.add(foldedAlias);
      metricAliasNames.add(alias);
    } catch (error) {
      errors.push(`Calculated metric ${alias}: ${error.message}`);
    }
  });
  if (errors.length) return { sql: '', notes, errors };

  const isGrouped = aggSelects.length > 0 || groupCols.length > 0;

  const selectItems = [
    ...(isGrouped ? groupCols.map(columnRef) : selectCols),
    ...aggSelects,
    ...calculatedMetricSelects,
  ];
  if (!selectItems.length) {
    notes.push('-- add columns or an aggregate — nothing to select yet');
    selectItems.push('*');
  }

  const lines = [];
  lines.push(`SELECT${state.distinct && !isGrouped ? ' DISTINCT' : ''}`);
  lines.push(selectItems.map((s, i) => `  ${s}${i < selectItems.length - 1 ? ',' : ''}`).join('\n'));
  lines.push(`FROM ${tableRef({ type }, table)}${join ? ` AS ${quoteIdentifier(type, 'base')}` : ''}`);
  if (join) {
    const joinType = String(join.type || 'INNER').toUpperCase();
    const safeJoinType = ['INNER', 'LEFT'].includes(joinType) ? joinType : 'INNER';
    if (safeJoinType !== joinType) notes.push(`-- unsupported join type ${join.type}; using INNER`);
    lines.push(`${safeJoinType} JOIN ${tableRef({ type }, { schema: join.schema, name: join.tableName })} AS ${quoteIdentifier(type, 'joined')} ON ${columnRef(join.leftColumn)} = ${columnRef(join.rightColumn)}`);
  }

  const conditions = (state.filters || [])
    .map(f => {
      const col = columnName(f.col);
      const sourceKnown = columnSource(f.col) === 'joined' ? joinedKnown : known;
      if ((sourceKnown.size || columns.length) && !sourceKnown.has(col)) {
        notes.push(`-- skipped filter on unknown column ${col}`);
        return null;
      }
      const cond = _condition(type, { ...f, col: join ? (typeof f.col === 'object' ? f.col : {
        table: columnSource(f.col), name: col,
      }) : f.col });
      if (!cond) notes.push(`-- skipped incomplete filter (${f.col} ${f.op})`);
      return cond;
    })
    .filter(Boolean);

  if (conditions.length) {
    const glue = `\n  ${state.conjunction || 'AND'} `;
    lines.push(`WHERE ${conditions.join(glue)}`);
  }

  if (isGrouped && groupCols.length) {
    lines.push(`GROUP BY ${groupCols.map(columnRef).join(', ')}`);
  }

  const havingConditions = (state.having || []).map(f => {
    if (!aggSelects.length) {
      notes.push('-- skipped HAVING filter — add an aggregate first');
      return null;
    }
    const fn = String(f.fn || '').toUpperCase();
    const col = f.col === '*' ? '*' : columnRef(f.col);
    const operators = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' };
    if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(fn) || !operators[f.op] || String(f.value ?? '').trim() === '') {
      notes.push(`-- skipped incomplete HAVING filter (${fn} ${f.op})`);
      return null;
    }
    const exists = (state.aggregates || []).some(a => String(a.fn).toUpperCase() === fn &&
      (a.col === '*' && f.col === '*' || a.col !== '*' && f.col !== '*' &&
        columnName(a.col) === columnName(f.col) && columnSource(a.col) === columnSource(f.col)));
    if (!exists) {
      notes.push(`-- skipped HAVING filter on unselected ${fn}(${f.col})`);
      return null;
    }
    return `${fn}(${col}) ${operators[f.op]} ${sqlLiteral(f.value)}`;
  }).filter(Boolean);
  if (havingConditions.length) lines.push(`HAVING ${havingConditions.join(`\n  ${state.havingConjunction === 'OR' ? 'OR' : 'AND'} `)}`);

  const usedAliases = new Set([...aggregateAliases, ...metricAliasNames]);
  const orderItems = (state.orderBy || [])
    .filter(o => (columns.length ? known.has(columnName(o.col)) || usedAliases.has(o.col) || join : true))
    .map(o => `${usedAliases.has(o.col) ? quoteIdentifier(type, o.col) : columnRef(o.col)} ${o.dir === 'desc' ? 'DESC' : 'ASC'}`);
  if (orderItems.length) lines.push(`ORDER BY ${orderItems.join(', ')}`);

  const limit = parseInt(state.limit, 10);
  if (Number.isFinite(limit) && limit > 0) lines.push(`LIMIT ${limit}`);
  else notes.push('-- no LIMIT set — the query may return a lot of rows');

  return { sql: lines.join('\n') + ';', notes, errors };
}
