const { connectionCreate } = require('../../src/validation/schemas');

describe('connection source types', () => {
  it('accepts a ClickHouse HTTP source', () => {
    const { error } = connectionCreate.validate({
      name: 'Warehouse', type: 'clickhouse', host: 'clickhouse.example.test',
      port: 8443, database_name: 'analytics', username: 'reader', ssl_enabled: true,
    });
    expect(error).toBeUndefined();
  });

  it('accepts a local DuckDB file source', () => {
    const { error } = connectionCreate.validate({
      name: 'Local analytics', type: 'duckdb', database_name: '/data/analytics.duckdb',
    });
    expect(error).toBeUndefined();
  });

  it('rejects unknown source types', () => {
    const { error } = connectionCreate.validate({ name: 'Other', type: 'oracle' });
    expect(error).toBeDefined();
  });
});
