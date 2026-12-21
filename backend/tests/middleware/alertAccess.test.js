jest.mock('../../src/db');

const db = require('../../src/db');
const { queryGrant } = require('../../src/middleware/access');

function request(user) {
  return {
    body: { query_id: 'query-1' },
    user,
  };
}

it('denies an editor without ownership and current source grant', async () => {
  db.query.mockResolvedValue({ rows: [] });
  const next = jest.fn();
  const req = request({ id: 'editor-2', role: 'editor' });

  await queryGrant(r => r.body.query_id, { requireOwner: true })(req, {}, next);

  expect(db.query.mock.calls[0][0]).toContain('q.created_by=$1');
  expect(db.query.mock.calls[0][0]).toContain('connection_grants');
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
});

it('allows an owner only after its current source grant is found', async () => {
  db.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
  const next = jest.fn();
  const req = request({ id: 'editor-1', role: 'editor' });

  await queryGrant(r => r.body.query_id, { requireOwner: true })(req, {}, next);

  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('q.id=$2'), ['editor-1', 'query-1']);
  expect(next).toHaveBeenCalledWith();
});

it('keeps the query and source checks in the repository even for administrator creation', async () => {
  db.query.mockClear();
  db.query.mockResolvedValue({ rows: [] });
  const repo = require('../../src/repositories/alertRepository');
  await expect(repo.create({
    name: 'Alert', queryId: 'query-1', columnName: 'revenue', operator: 'gt',
    threshold: 1, cronExpression: '0 * * * *', createdBy: 'admin-1', admin: true,
  })).resolves.toBeNull();
  expect(db.query.mock.calls[0][0]).toContain('connection_grants');
  expect(db.query.mock.calls.at(-1)[1].at(-1)).toBe(true);
});
