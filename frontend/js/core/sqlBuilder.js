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
  const schema = table.schema || 'public';
  return `${quoteIdentifier('postgres', schema)}.${quoteIdentifier('postgres', table.name)}`;
}

export function sqlLiteral(value) {
  const s = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

// Drill-down SQL is copied, edited, and saved as standalone SQL text.
export function drilldownSql(type, baseSql, column, label) {
  const base = baseSql.replace(/;\s*$/, '').trim();
  if (!base || !['mysql', 'postgres', 'sqlite'].includes(type)) return null;

  const value = String(label);
  let literal;
  if (/^-?\d+(\.\d+)?$/.test(value.trim())) {
    literal = value.trim();
  } else if (type === 'mysql') {
    // Hex carries only data bytes in either MySQL backslash mode.
    const hex = Array.from(new TextEncoder().encode(value), byte => byte.toString(16).padStart(2, '0')).join('');
    literal = `_utf8mb4 X'${hex}'`;
  } else if (type === 'postgres') {
    // Escape strings have the same rules regardless of standard_conforming_strings.
    literal = `E'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
  } else {
    // Keep raw backslashes and NULs out of the SQL text.
    literal = value.split(/([\\\0])/).map(part => {
      if (part === '\\') return 'char(92)';
      if (part === '\0') return 'char(0)';
      return `'${part.replace(/'/g, "''")}'`;
    }).join(' || ');
  }

  return `SELECT *\nFROM (\n${base}\n) AS drilldown_source\nWHERE ${quoteIdentifier(type, column)} = ${literal}\nLIMIT 200;`;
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
  return `${String(fn).toLowerCase()}_${col === '*' ? 'all' : String(col).toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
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
  const col = quoteIdentifier(type, f.col);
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

/**
 * Generates a single-table SELECT.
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
 * @param {string[]} [p.state.groupBy]
 * @param {Array<{col:string,dir:'asc'|'desc'}>} [p.state.orderBy]
 * @param {string|number} [p.state.limit]
 * @returns {{sql:string, notes:string[]}}
 */
export function generateSelect({ connectionType, schema, tableName, columns = [], state }) {
  const type = connectionType || 'postgres';
  const notes = [];
  const known = new Set(columns.map(c => c.name));

  const table = { schema, name: tableName };
  if (!tableName) return { sql: '', notes: ['Pick a connection and table to start building.'] };

  const selectedColumns = state.selectedColumns || [];
  const selectCols = selectedColumns.length
    ? selectedColumns.map(c => quoteIdentifier(type, c))
    : ['*'];

  const usedAliases = new Set();
  const aggSelects = (state.aggregates || [])
    .filter(a => {
      if (a.col === '*') {
        if (a.fn !== 'COUNT') { notes.push(`-- skipped ${a.fn}(*) — only COUNT supports all rows`); return false; }
        return true;
      }
      if (columns.length && !known.has(a.col)) { notes.push(`-- skipped ${a.fn} on unknown column ${a.col}`); return false; }
      return true;
    })
    .map(a => {
      const inner = a.col === '*' ? '*' : quoteIdentifier(type, a.col);
      let alias = aggAlias(a.fn, a.col);
      while (usedAliases.has(alias)) alias += '_x';
      usedAliases.add(alias);
      return `${a.fn}(${inner}) AS ${quoteIdentifier(type, alias)}`;
    });

  const groupCols = (state.groupBy && state.groupBy.length)
    ? state.groupBy
    : ((state.aggregates || []).length ? selectedColumns : []);

  const isGrouped = aggSelects.length > 0 || groupCols.length > 0;

  const selectItems = [
    ...(isGrouped ? groupCols.map(c => quoteIdentifier(type, c)) : selectCols),
    ...aggSelects,
  ];
  if (!selectItems.length) {
    notes.push('-- add columns or an aggregate — nothing to select yet');
    selectItems.push('*');
  }

  const lines = [];
  lines.push(`SELECT${state.distinct && !isGrouped ? ' DISTINCT' : ''}`);
  lines.push(selectItems.map((s, i) => `  ${s}${i < selectItems.length - 1 ? ',' : ''}`).join('\n'));
  lines.push(`FROM ${tableRef({ type }, table)}`);

  const conditions = (state.filters || [])
    .map(f => {
      if (columns.length && !known.has(f.col)) {
        notes.push(`-- skipped filter on unknown column ${f.col}`);
        return null;
      }
      const cond = _condition(type, f);
      if (!cond) notes.push(`-- skipped incomplete filter (${f.col} ${f.op})`);
      return cond;
    })
    .filter(Boolean);

  if (conditions.length) {
    const glue = `\n  ${state.conjunction || 'AND'} `;
    lines.push(`WHERE ${conditions.join(glue)}`);
  }

  if (isGrouped && groupCols.length) {
    lines.push(`GROUP BY ${groupCols.map(c => quoteIdentifier(type, c)).join(', ')}`);
  }

  const orderItems = (state.orderBy || [])
    .filter(o => (columns.length ? known.has(o.col) || usedAliases.has(o.col) : true))
    .map(o => `${quoteIdentifier(type, o.col)} ${o.dir === 'desc' ? 'DESC' : 'ASC'}`);
  if (orderItems.length) lines.push(`ORDER BY ${orderItems.join(', ')}`);

  const limit = parseInt(state.limit, 10);
  if (Number.isFinite(limit) && limit > 0) lines.push(`LIMIT ${limit}`);
  else notes.push('-- no LIMIT set — the query may return a lot of rows');

  return { sql: lines.join('\n') + ';', notes };
}
