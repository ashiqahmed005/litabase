function defaultSchema(connection) {
  switch (connection?.type) {
    case 'postgres': return 'public';
    case 'sqlite': return 'main';
    case 'clickhouse': return connection.database_name || 'default';
    case 'mysql': return connection.database_name || null;
    default: return null;
  }
}

function resolveSchema(connection, schema) {
  return schema || defaultSchema(connection);
}

function parseList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function clean(value) {
  return typeof value === 'string' && value.length ? value : null;
}

function normalizeHiddenTables(connection, items = connection?.hidden_tables) {
  const seen = new Set();
  const result = [];
  for (const item of parseList(items)) {
    const table = clean(item?.table);
    if (!table) continue;
    const schema = resolveSchema(connection, clean(item?.schema));
    const key = JSON.stringify([schema, table]);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ schema, table });
  }
  return result;
}

function normalizeHiddenColumns(connection, items = connection?.hidden_columns) {
  const seen = new Set();
  const result = [];
  for (const item of parseList(items)) {
    const table = clean(item?.table);
    const column = clean(item?.column);
    if (!table || !column) continue;
    const schema = resolveSchema(connection, clean(item?.schema));
    const key = JSON.stringify([schema, table, column]);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ schema, table, column });
  }
  return result;
}

function tableKey(connection, schema, table) {
  return JSON.stringify([resolveSchema(connection, schema), table]);
}

function columnKey(connection, schema, table, column) {
  return JSON.stringify([resolveSchema(connection, schema), table, column]);
}

function hiddenTableKeys(connection) {
  return new Set(normalizeHiddenTables(connection).map(item => JSON.stringify([item.schema, item.table])));
}

function hiddenColumnKeys(connection) {
  return new Set(normalizeHiddenColumns(connection).map(item => JSON.stringify([item.schema, item.table, item.column])));
}

function isTableHidden(connection, schema, table) {
  return hiddenTableKeys(connection).has(tableKey(connection, schema, table));
}

function filterTables(connection, tables) {
  const hidden = hiddenTableKeys(connection);
  return (Array.isArray(tables) ? tables : []).filter(table => !hidden.has(tableKey(connection, table.schema, table.name)));
}

function filterColumns(connection, schema, table, columns) {
  if (isTableHidden(connection, schema, table)) return [];
  const hidden = hiddenColumnKeys(connection);
  return (Array.isArray(columns) ? columns : []).filter(column => !hidden.has(columnKey(connection, schema, table, column.name)));
}

function filterSchema(connection, tables) {
  const hiddenTables = hiddenTableKeys(connection);
  const hiddenColumns = hiddenColumnKeys(connection);
  const result = [];
  for (const table of Array.isArray(tables) ? tables : []) {
    const key = tableKey(connection, table.schema, table.name);
    if (hiddenTables.has(key)) continue;
    const columns = (table.columns || []).filter(column =>
      !hiddenColumns.has(columnKey(connection, table.schema, table.name, column.name)));
    result.push({ ...table, columns });
  }
  return result;
}

module.exports = {
  defaultSchema,
  resolveSchema,
  normalizeHiddenTables,
  normalizeHiddenColumns,
  isTableHidden,
  filterTables,
  filterColumns,
  filterSchema,
};
