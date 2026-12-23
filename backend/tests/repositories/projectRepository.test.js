jest.mock('../../src/db');
const db = require('../../src/db');
const repo = require('../../src/repositories/projectRepository');
const { ConflictError } = require('../../src/errors/AppError');

beforeEach(() => jest.clearAllMocks());

it('builds explicit project source authorization that excludes legacy grants', () => {
  const sql = repo.sourceAccessSql('d.project_id', 'q.connection_id', '$1');
  expect(sql).toContain('project_source_grants');
  expect(sql).toContain('project_sources');
  expect(sql).toContain("NOT pu.suspended AND pu.role IN ('admin', 'editor')");
  expect(sql).toContain("pmm.role = 'author'");
  expect(sql).not.toContain('connection_grants');
});

it('clears project source grants when membership becomes reader or is removed', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ project_id: 'p', user_id: 'u', role: 'reader' }] });
  db.query.mockResolvedValueOnce({ rowCount: 1 });
  await repo.setMember('p', 'u', 'reader', 'admin', db);
  expect(db.query.mock.calls[0][0]).toContain('INSERT INTO project_members');
  expect(db.query.mock.calls[1]).toEqual([
    'DELETE FROM project_source_grants WHERE project_id = $1 AND user_id = $2',
    ['p', 'u'],
  ]);

  db.query.mockReset();
  db.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 1 });
  expect(await repo.removeMember('p', 'u', db)).toBe(true);
  expect(db.query.mock.calls[0][0]).toContain('DELETE FROM project_source_grants');
  expect(db.query.mock.calls[1][0]).toContain('DELETE FROM project_members');
});

it('blocks deleting a project while resources still reference it', async () => {
  db.query.mockResolvedValueOnce({ rowCount: 1 });
  await expect(repo.remove('p', db)).rejects.toBeInstanceOf(ConflictError);
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0][0]).toContain('FROM dashboards WHERE project_id');
  expect(db.query.mock.calls[0][0]).toContain('FROM queries WHERE project_id');
  expect(db.query.mock.calls[0][0]).toContain('FROM data_models WHERE project_id');
});

it('checks project creation rights and explicit source access through the database', async () => {
  expect(await repo.canUseProjectSource('', 'c', 'u')).toBe(false);
  expect(await repo.canUseProjectSource('p', '', 'u')).toBe(false);
  expect(await repo.canUseProjectSource('p', 'c', '')).toBe(false);

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  expect(await repo.canUseProjectSource('p', 'c', 'u')).toBe(true);
  expect(db.query.mock.calls[0][1]).toEqual(['p', 'c', 'u']);

  db.query.mockReset();
  db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await expect(repo.assertCanCreateInProject('p', { id: 'u', role: 'editor' }))
    .rejects.toMatchObject({ statusCode: 403 });
  expect(db.query.mock.calls[0][1]).toEqual(['p', false, 'u']);

  db.query.mockReset();
  db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
  await expect(repo.assertCanCreateInProject('missing', { id: 'u', role: 'viewer' }))
    .rejects.toMatchObject({ statusCode: 404 });
});
