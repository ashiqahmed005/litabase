const { validate } = require('../../src/middleware/validate');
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
