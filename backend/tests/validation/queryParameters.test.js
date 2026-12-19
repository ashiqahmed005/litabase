const schemas = require('../../src/validation/schemas');
const { validate } = require('../../src/middleware/validate');

const query = {
  connection_id: '123e4567-e89b-42d3-a456-426614174000',
  sql: 'SELECT $1, $2, $3, $4',
};

describe('query parameter request validation', () => {
  it('accepts JSON scalar types and optional omitted parameters', () => {
    expect(schemas.queryRun.validate({ ...query, parameters: ['North', 7, true, null] }).error).toBeUndefined();
    expect(schemas.queryRun.validate({ ...query, parameters: ['', 'a'] }).error).toBeUndefined();
    expect(schemas.queryRun.validate(query).error).toBeUndefined();
    expect(schemas.queryRunSaved.validate({ parameters: [null] }).error).toBeUndefined();
    expect(schemas.queryRunSaved.validate({ parameters: [''] }).error).toBeUndefined();
    expect(schemas.queryRunSaved.validate({ widget_id: '123e4567-e89b-42d3-a456-426614174000' }).error).toBeUndefined();
    expect(schemas.queryRunSaved.validate({
      widget_id: '123e4567-e89b-42d3-a456-426614174000',
      filters: [{ column: 'region', op: 'eq', values: ['North'] }],
    }).error).toBeUndefined();
  });

  it.each([
    ['not an array', 'North'],
    ['object value', [{ value: 'North' }]],
    ['nested array', [['North']]],
    ['oversized string', ['x'.repeat(4097)]],
    ['more than 100 values', Array(101).fill(1)],
  ])('rejects %s', (_label, parameters) => {
    expect(schemas.queryRun.validate({ ...query, parameters }).error).toBeDefined();
  });

  it('rejects values on dashboard widget runs as a 400 validation error', () => {
    const req = { body: { widget_id: '123e4567-e89b-42d3-a456-426614174000', parameters: [7] } };
    const next = jest.fn();

    validate(schemas.queryRunSaved)(req, {}, next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 400 });
  });

  it('rejects malformed direct saved-query parameters as a 400 validation error', () => {
    const req = { body: { parameters: [{ value: 7 }] } };
    const next = jest.fn();

    validate(schemas.queryRunSaved)(req, {}, next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 400 });
  });

  it('rejects mixing dashboard filters with direct query parameters', () => {
    expect(schemas.queryRunSaved.validate({
      filters: [{ column: 'region', op: 'eq', values: ['North'] }],
      parameters: ['North'],
    }).error).toBeDefined();
  });

  it('validates bounded numeric threshold alert configuration', () => {
    const alert = {
      name: 'Revenue low', query_id: '123e4567-e89b-42d3-a456-426614174000',
      column_name: 'revenue', operator: 'lt', threshold: 100,
      cron_expression: '0 * * * *',
    };
    expect(schemas.alertCreate.validate(alert).error).toBeUndefined();
    expect(schemas.alertCreate.validate({ ...alert, operator: 'DROP TABLE' }).error).toBeDefined();
    expect(schemas.alertCreate.validate({ ...alert, threshold: '100' }).error).toBeDefined();
    expect(schemas.alertCreate.validate({ ...alert, column_name: 'x'.repeat(201) }).error).toBeDefined();
    expect(schemas.alertUpdate.validate({ is_active: false }).error).toBeUndefined();
    expect(schemas.alertUpdate.validate({}).error).toBeDefined();
  });
});
