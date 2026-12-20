const schemas = require('../../src/validation/schemas');
const { validate } = require('../../src/middleware/validate');

const model = {
  name: 'Monthly Revenue',
  description: 'Revenue by month',
  sql_text: 'SELECT 1',
  connection_id: '123e4567-e89b-42d3-a456-426614174000',
  fields: ['month', 'revenue'],
};

describe('data model request validation', () => {
  it('accepts a model with optional description and fields', () => {
    expect(schemas.modelCreate.validate(model).error).toBeUndefined();
    expect(schemas.modelCreate.validate({
      name: model.name, sql_text: model.sql_text, connection_id: model.connection_id,
    }).error).toBeUndefined();
    expect(schemas.modelUpdate.validate({ name: 'Updated' }).error).toBeUndefined();
    expect(schemas.modelUpdate.validate({ fields: [] }).error).toBeUndefined();
  });

  it('trims field names and strips unknown keys', () => {
    const req = {
      body: {
        ...model,
        fields: [' month ', 'revenue'],
        unexpected: 'ignored',
      },
    };
    const next = jest.fn();
    validate(schemas.modelCreate)(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.body.fields).toEqual(['month', 'revenue']);
    expect(req.body).not.toHaveProperty('unexpected');
  });

  it.each([
    ['missing name', { ...model, name: undefined }],
    ['missing SQL', { ...model, sql_text: undefined }],
    ['missing connection', { ...model, connection_id: undefined }],
    ['invalid connection id', { ...model, connection_id: 'not-a-uuid' }],
    ['non-array fields', { ...model, fields: 'month,revenue' }],
    ['empty field name', { ...model, fields: [''] }],
    ['duplicate field names', { ...model, fields: ['month', 'month'] }],
    ['too many fields', { ...model, fields: Array.from({ length: 101 }, (_, index) => `field_${index}`) }],
    ['oversized field name', { ...model, fields: ['x'.repeat(201)] }],
    ['oversized SQL', { ...model, sql_text: 'x'.repeat(100_001) }],
  ])('rejects %s', (_label, payload) => {
    expect(schemas.modelCreate.validate(payload).error).toBeDefined();
  });

  it('rejects an empty update through validation middleware', () => {
    const req = { body: {} };
    const next = jest.fn();
    validate(schemas.modelUpdate)(req, {}, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 400 });
  });
});
