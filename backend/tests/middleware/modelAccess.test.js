jest.mock('../../src/db');

const db = require('../../src/db');
const { modelGrant } = require('../../src/middleware/access');

function request(user) {
  return { params: { id: 'model-1' }, user };
}

it('denies an editor who is not the owner and lacks a current source grant', async () => {
  db.query.mockResolvedValue({ rows: [] });
  const next = jest.fn();

  await modelGrant(req => req.params.id, { requireOwner: true })(
    request({ id: 'editor-2', role: 'editor' }), {}, next
  );

  expect(db.query.mock.calls[0][0]).toContain('m.created_by=$1');
  expect(db.query.mock.calls[0][0]).toContain('connection_grants');
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
});

it('allows an owner only after their current source grant is found', async () => {
  db.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
  const next = jest.fn();

  await modelGrant(req => req.params.id, { requireOwner: true })(
    request({ id: 'editor-1', role: 'editor' }), {}, next
  );

  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('m.id=$2'), ['editor-1', 'model-1']);
  expect(next).toHaveBeenCalledWith();
});

it('requires a current source grant even for administrators', async () => {
  db.query.mockResolvedValue({ rows: [] });
  const next = jest.fn();

  await modelGrant(req => req.params.id, { requireOwner: true })(
    request({ id: 'admin-1', role: 'admin' }), {}, next
  );

  expect(db.query.mock.calls[0][0]).toContain("AND (m.created_by=$1 OR u.role='admin')");
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
});
