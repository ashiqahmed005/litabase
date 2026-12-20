// ===== SQL Builder (pure) =====
// Dialect-aware SELECT generation for the visual query builder.
// No DOM/service imports — pure functions so it is unit-testable.
// Quoting rules mirror the ones used across the frontend (editor.js).

export function quoteIdentifier(type, name) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function tableRef(connection, table) {
  if (connection.type === 'mysql') return quoteIdentifier('mysql', table.name);
  if (connection.type === 'sqlite') return quoteIdentifier('sqlite', table.name);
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
 * @param {string} p.connectionType  'postgres' | 'mysql' | 'sqlite'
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
  if (!tableName) return { sql: '', notes: ['Pick a connection and table to start building.'] };

  const selectedColumns = state.selectedColumns || [];
  const selectCols = selectedColumns.length
    ? selectedColumns.map(columnRef)
    : ['*'];

  const validAggregates = (state.aggregates || [])
    .filter(a => {
      if (a.col === '*') {
        if (a.fn !== 'COUNT') { notes.push(`-- skipped ${a.fn}(*) — only COUNT supports all rows`); return false; }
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
  const usedAliases = new Set(aggregateAliases);
  const aggSelects = validAggregates.map((a, index) => {
      const inner = a.col === '*' ? '*' : columnRef(a.col);
      const alias = aggregateAliases[index];
      return `${a.fn}(${inner}) AS ${quoteIdentifier(type, alias)}`;
    });

  const groupCols = (state.groupBy && state.groupBy.length)
    ? state.groupBy
    : ((state.aggregates || []).length ? selectedColumns : []);

  const isGrouped = aggSelects.length > 0 || groupCols.length > 0;

  const selectItems = [
    ...(isGrouped ? groupCols.map(columnRef) : selectCols),
    ...aggSelects,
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

  const orderItems = (state.orderBy || [])
    .filter(o => (columns.length ? known.has(columnName(o.col)) || usedAliases.has(o.col) || join : true))
    .map(o => `${usedAliases.has(o.col) ? quoteIdentifier(type, o.col) : columnRef(o.col)} ${o.dir === 'desc' ? 'DESC' : 'ASC'}`);
  if (orderItems.length) lines.push(`ORDER BY ${orderItems.join(', ')}`);

  const limit = parseInt(state.limit, 10);
  if (Number.isFinite(limit) && limit > 0) lines.push(`LIMIT ${limit}`);
  else notes.push('-- no LIMIT set — the query may return a lot of rows');

  return { sql: lines.join('\n') + ';', notes };
}
