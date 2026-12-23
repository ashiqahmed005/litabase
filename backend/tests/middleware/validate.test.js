const { validate, validateProjectContext, validateListScope } = require('../../src/middleware/validate');
const Joi = require('joi');
const { ValidationError } = require('../../src/errors/AppError');

const schema = Joi.object({
  name: Joi.string().min(2).required(),
  type: Joi.string().valid('a', 'b').required(),
});

function run(body) {
  const next = jest.fn();
  const req = { body };
  validate(schema)(req, {}, next);
  return { next, req };
}

describe('validate() middleware', () => {
  it('calls next without error for a valid body', () => {
    const { next } = run({ name: 'abc', type: 'a' });
    expect(next).toHaveBeenCalledWith();
    expect(next).not.toHaveBeenCalledWith(expect.any(Error));
  });

  it('calls next with a 400 ValidationError for an invalid body', () => {
    const { next } = run({ name: 'x' });
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/type/i);
  });

  it('aggregates all field errors, not just the first', () => {
    const { next } = run({});
    const err = next.mock.calls[0][0];
    expect(err.message).toMatch(/name/i);
    expect(err.message).toMatch(/type/i);
  });

  it('strips unknown keys and exposes the sanitized body on req', () => {
    const { req, next } = run({ name: 'abc', type: 'a', evil: 'inject' });
    expect(next).toHaveBeenCalledWith();
    expect(req.body).toEqual({ name: 'abc', type: 'a' });
  });
});

describe('validateProjectContext() middleware', () => {
  const projectId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';

  it('leaves requests without a project context unchanged', () => {
    const next = jest.fn();
    const req = { query: { table: 'orders' } };
    validateProjectContext(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({ table: 'orders' });
  });

  it('normalizes a valid project_id query parameter', () => {
    const next = jest.fn();
    const req = { query: { project_id: projectId.toUpperCase(), table: 'orders' } };
    validateProjectContext(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({ project_id: projectId, table: 'orders' });
  });

  it('returns a 400 ValidationError for an invalid project_id', () => {
    const next = jest.fn();
    validateProjectContext({ query: { project_id: 'not-a-uuid' } }, {}, next);
    expect(next.mock.calls[0][0]).toBeInstanceOf(ValidationError);
  });
});

describe('validateListScope() middleware', () => {
  const projectId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';

  it('leaves list requests without a scope filter unchanged', () => {
    const next = jest.fn();
    const req = { query: {} };
    validateListScope(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({});
  });

  it('normalizes a valid project_id and accepts legacy scope', () => {
    const next = jest.fn();
    const projectReq = { query: { project_id: projectId.toUpperCase() } };
    validateListScope(projectReq, {}, next);
    expect(next).toHaveBeenLastCalledWith();
    expect(projectReq.query).toEqual({ project_id: projectId });

    const legacyReq = { query: { scope: 'legacy' } };
    validateListScope(legacyReq, {}, next);
    expect(next).toHaveBeenLastCalledWith();
    expect(legacyReq.query).toEqual({ scope: 'legacy' });
  });

  it.each([
    { project_id: 'not-a-uuid' },
    { scope: 'all' },
    { scope: 'legacy', project_id: projectId },
  ])('rejects invalid scope filters: %j', query => {
    const next = jest.fn();
    validateListScope({ query }, {}, next);
    expect(next.mock.calls[0][0]).toBeInstanceOf(ValidationError);
  });
});
