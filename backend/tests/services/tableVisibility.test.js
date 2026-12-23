const {
  defaultSchema,
  resolveSchema,
  normalizeHiddenTables,
  normalizeHiddenColumns,
  isTableHidden,
  filterTables,
  filterColumns,
  filterSchema,
} = require('../../src/services/tableVisibility');

const postgres = { type: 'postgres' };
const mysql = { type: 'mysql', database_name: 'shop' };
const clickhouse = { type: 'clickhouse' };

describe('tableVisibility', () => {
  it('resolves a default schema per connector type', () => {
    expect(defaultSchema(postgres)).toBe('public');
    expect(defaultSchema({ type: 'sqlite' })).toBe('main');
    expect(defaultSchema(mysql)).toBe('shop');
    expect(defaultSchema(clickhouse)).toBe('default');
    expect(resolveSchema(clickhouse, 'analytics')).toBe('analytics');
  });

  it('normalizes, de-duplicates and drops incomplete hide-list entries', () => {
    const connection = {
      ...postgres,
      hidden_tables: [{ table: 'secrets' }, { schema: 'public', table: 'secrets' }, { schema: 'public' }],
      hidden_columns: [
        { table: 'orders', column: 'card_number' },
        { schema: 'public', table: 'orders', column: 'card_number' },
      ],
    };
    expect(normalizeHiddenTables(connection)).toEqual([{ schema: 'public', table: 'secrets' }]);
    expect(normalizeHiddenColumns(connection)).toEqual([
      { schema: 'public', table: 'orders', column: 'card_number' },
    ]);
  });

  it('filters hidden tables, columns and schema metadata', () => {
    const connection = {
      ...postgres,
      hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'card_number' }],
    };

    expect(isTableHidden(connection, 'public', 'secrets')).toBe(true);
    expect(isTableHidden(connection, 'public', 'orders')).toBe(false);
    expect(filterTables(connection, [
      { schema: 'public', name: 'orders' },
      { schema: 'public', name: 'secrets' },
    ])).toEqual([{ schema: 'public', name: 'orders' }]);
    expect(filterColumns(connection, 'public', 'orders', [
      { name: 'id' }, { name: 'card_number' },
    ])).toEqual([{ name: 'id' }]);
    expect(filterColumns(connection, 'public', 'secrets', [{ name: 'token' }])).toEqual([]);
    expect(filterSchema(connection, [
      { schema: 'public', name: 'orders', columns: [{ name: 'id' }, { name: 'card_number' }] },
      { schema: 'public', name: 'secrets', columns: [{ name: 'token' }] },
    ])).toEqual([
      { schema: 'public', name: 'orders', columns: [{ name: 'id' }] },
    ]);
  });
});
