const { connectionCreate, connectionUpdate } = require('../../src/validation/schemas');

describe('connection source types', () => {
  it('accepts a ClickHouse HTTP source', () => {
    const { error } = connectionCreate.validate({
      name: 'Warehouse', type: 'clickhouse', host: 'clickhouse.example.test',
      port: 8443, database_name: 'analytics', username: 'reader', ssl_enabled: true,
    });
    expect(error).toBeUndefined();
  });

  it('rejects unknown source types', () => {
    const { error } = connectionCreate.validate({ name: 'Other', type: 'oracle' });
    expect(error).toBeDefined();
  });

  it('allows partial connection updates while still validating supplied fields', () => {
    expect(connectionUpdate.validate({ ssl_enabled: false }).error).toBeUndefined();
    expect(connectionUpdate.validate({ type: 'oracle' }).error).toBeDefined();
    expect(connectionUpdate.validate({}).error).toBeDefined();
  });
});
