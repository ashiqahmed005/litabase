const { createConnectorRegistry } = require('../../src/connectors/registry');
const { getConnector, getConnectorTypes } = require('../../src/services/queryRunner');

const run = jest.fn();
const listColumns = jest.fn();
const quoteIdentifier = jest.fn();
const connector = {
  readOnly: true,
  requiresHostLogin: false,
  run,
  tablesSql: 'SELECT name FROM tables',
  schemaSql: 'SELECT name, column_name FROM columns',
  listColumns,
  quoteIdentifier,
};

describe('connector registry', () => {
  it('registers existing engines against one read-only driver contract', () => {
    expect(getConnectorTypes().sort()).toEqual(['clickhouse', 'duckdb', 'mysql', 'postgres', 'sqlite']);
    for (const type of getConnectorTypes()) {
      const current = getConnector(type);
      expect(current).toMatchObject({ type, readOnly: true });
      expect(typeof current.run).toBe('function');
      expect(typeof current.listColumns).toBe('function');
      expect(typeof current.quoteIdentifier).toBe('function');
      expect(current.tablesSql.trim()).not.toBe('');
      expect(current.schemaSql.trim()).not.toBe('');
    }
  });

  it('rejects connector definitions that omit contract methods or read-only policy', () => {
    expect(() => createConnectorRegistry({ test: { ...connector, run: undefined } }))
      .toThrow('Connector test must implement run()');
    expect(() => createConnectorRegistry({ test: { ...connector, readOnly: false } }))
      .toThrow('Connector test must declare readOnly: true');
    expect(() => createConnectorRegistry({}))
      .toThrow('At least one connector is required');
  });

  it('rejects unsupported engines instead of selecting a fallback driver', () => {
    expect(() => getConnector('oracle')).toThrow('Unsupported connection type: oracle');
  });

  it('enforces remote host and login requirements through the connector API', () => {
    expect(() => getConnector('postgres').run({ type: 'postgres' }, 'SELECT 1', null, {}))
      .toThrow('Explicit source host and read-only login required');
    expect(() => getConnector('mysql').run({ type: 'mysql', host: 'db' }, 'SELECT 1', null, {}))
      .toThrow('Explicit source host and read-only login required');
  });

  it('keeps the registry immutable and preserves object-method context', () => {
    const selfAwareConnector = {
      ...connector,
      run() { return this.type; },
    };
    const registry = createConnectorRegistry({ test: selfAwareConnector });
    expect(Object.isFrozen(registry)).toBe(true);
    expect(Object.isFrozen(registry.get('test'))).toBe(true);
    expect(registry.types()).toEqual(['test']);
    expect(registry.get('test').run()).toBe('test');
  });

  it('preserves and binds required methods inherited from connector classes', () => {
    class ClassConnector {
      #marker = 'instance context';

      constructor() {
        this.readOnly = true;
        this.requiresHostLogin = false;
        this.tablesSql = 'SELECT name FROM tables';
        this.schemaSql = 'SELECT name, column_name FROM columns';
      }

      run() { return this.#marker; }
      listColumns() { return this.#marker; }
      quoteIdentifier() { return this.#marker; }
    }

    const definition = new ClassConnector();
    const registered = createConnectorRegistry({ classed: definition }).get('classed');

    expect(registered.run()).toBe('instance context');
    expect(registered.listColumns()).toBe('instance context');
    expect(registered.quoteIdentifier()).toBe('instance context');
  });
});
