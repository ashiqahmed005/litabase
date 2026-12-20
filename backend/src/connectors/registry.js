const REQUIRED_METHODS = ['run', 'listColumns', 'quoteIdentifier'];

function createConnectorRegistry(definitions) {
  if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) {
    throw new TypeError('Connector definitions must be an object');
  }

  const connectors = Object.create(null);
  for (const [type, definition] of Object.entries(definitions)) {
    if (!/^[a-z][a-z0-9_-]*$/.test(type)) throw new TypeError(`Invalid connector type: ${type}`);
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new TypeError(`Connector definition is invalid: ${type}`);
    }
    for (const method of REQUIRED_METHODS) {
      if (typeof definition[method] !== 'function') {
        throw new TypeError(`Connector ${type} must implement ${method}()`);
      }
    }
    if (typeof definition.tablesSql !== 'string' || !definition.tablesSql.trim()) {
      throw new TypeError(`Connector ${type} must provide tablesSql`);
    }
    if (typeof definition.schemaSql !== 'string' || !definition.schemaSql.trim()) {
      throw new TypeError(`Connector ${type} must provide schemaSql`);
    }
    if (typeof definition.requiresHostLogin !== 'boolean') {
      throw new TypeError(`Connector ${type} must declare requiresHostLogin`);
    }
    if (definition.readOnly !== true) {
      throw new TypeError(`Connector ${type} must declare readOnly: true`);
    }
    const connector = { ...definition, type };
    for (const method of REQUIRED_METHODS) {
      connector[method] = Object.hasOwn(definition, method)
        ? definition[method]
        : definition[method].bind(definition);
    }
    connectors[type] = Object.freeze(connector);
  }

  if (!Object.keys(connectors).length) throw new TypeError('At least one connector is required');
  const types = Object.freeze(Object.keys(connectors));

  return Object.freeze({
    get(type) {
      const connector = connectors[type];
      if (!connector) throw new Error(`Unsupported connection type: ${type}`);
      return connector;
    },
    types() { return [...types]; },
  });
}

module.exports = { createConnectorRegistry };
