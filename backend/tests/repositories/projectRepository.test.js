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

it('lists projects for anonymous, administrator, and member users', async () => {
  expect(await repo.findAll({})).toEqual([]);
  expect(await repo.findAll(null)).toEqual([]);

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p' }] });
  expect(await repo.findAll({ id: 'a', role: 'admin' })).toEqual([{ id: 'p' }]);
  expect(db.query.mock.calls[0][0]).toContain('NULL::text AS member_role');
  expect(db.query.mock.calls[0][1]).toBeUndefined();

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p', member_role: 'reader' }] });
  expect(await repo.findAll({ id: 'u', role: 'editor' })).toEqual([
    { id: 'p', member_role: 'reader' },
  ]);
  expect(db.query.mock.calls[1][1]).toEqual(['u']);
});

it('finds accessible projects with role-specific queries', async () => {
  expect(await repo.findAccessible('p', null)).toBeNull();

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p' }] });
  expect(await repo.findAccessible('p', { id: 'a', role: 'admin' })).toEqual({ id: 'p' });

  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.findAccessible('missing', { id: 'a', role: 'admin' })).toBeNull();

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p', member_role: 'author' }] });
  expect(await repo.findAccessible('p', { id: 'u', role: 'editor' })).toEqual({
    id: 'p', member_role: 'author',
  });
  expect(db.query.mock.calls[2][1]).toEqual(['p', 'u']);

  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.findAccessible('missing', { id: 'u', role: 'viewer' })).toBeNull();
});

it('creates, checks, updates, and removes projects', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  expect(await repo.exists('p')).toBe(true);
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.exists('missing')).toBe(false);

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p', name: 'Sales' }] });
  expect(await repo.create({ id: 'p', name: 'Sales', createdBy: 'a' })).toEqual({
    id: 'p', name: 'Sales',
  });

  db.query.mockResolvedValueOnce({ rows: [{ id: 'p', name: 'New' }] });
  expect(await repo.update('p', { name: 'New' })).toEqual({ id: 'p', name: 'New' });
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.update('missing', { name: 'New' })).toBeNull();

  db.query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 1 });
  expect(await repo.remove('p')).toBe(true);
  db.query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 0 });
  expect(await repo.remove('missing')).toBe(false);
});

it('reads members, users, and membership roles', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ user_id: 'u' }] });
  expect(await repo.listMembers('p')).toEqual([{ user_id: 'u' }]);

  db.query.mockResolvedValueOnce({ rows: [{ id: 'u', role: 'editor' }] });
  expect(await repo.findUserForGrant('u')).toEqual({ id: 'u', role: 'editor' });
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.findUserForGrant('missing')).toBeNull();

  db.query.mockResolvedValueOnce({ rows: [{ role: 'author' }] });
  expect(await repo.membership('p', 'u')).toBe('author');
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.membership('p', 'missing')).toBeNull();
});

it('keeps source grants when setting an author memberships and reports missing removals', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ user_id: 'u', role: 'author' }] });
  expect(await repo.setMember('p', 'u', 'author', 'admin')).toEqual({
    user_id: 'u', role: 'author',
  });
  expect(db.query).toHaveBeenCalledTimes(1);

  db.query.mockReset();
  db.query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 0 });
  expect(await repo.removeMember('p', 'missing')).toBe(false);
});

it('groups source grants by connection and defaults sources without grants', async () => {
  db.query.mockResolvedValueOnce({
    rows: [
      { connection_id: 'c1', name: 'Shop' },
      { connection_id: 'c2', name: 'Events' },
    ],
  }).mockResolvedValueOnce({
    rows: [
      { connection_id: 'c1', user_id: 'u1', name: 'Ada', email: 'ada@example.com' },
      { connection_id: 'c1', user_id: 'u2', name: 'Bo', email: 'bo@example.com' },
    ],
  });

  expect(await repo.listSources('p')).toEqual([
    {
      connection_id: 'c1', name: 'Shop',
      grants: [
        { user_id: 'u1', name: 'Ada', email: 'ada@example.com' },
        { user_id: 'u2', name: 'Bo', email: 'bo@example.com' },
      ],
    },
    { connection_id: 'c2', name: 'Events', grants: [] },
  ]);
});

it('links, unlinks, and grants project sources', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  expect(await repo.sourceLinked('p', 'c')).toBe(true);
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.sourceLinked('p', 'c')).toBe(false);

  db.query.mockResolvedValueOnce({ rowCount: 1 });
  expect(await repo.linkSource('p', 'c', 'admin')).toBe(true);
  db.query.mockResolvedValueOnce({ rowCount: 0 });
  expect(await repo.linkSource('p', 'c', 'admin')).toBe(false);

  db.query.mockResolvedValueOnce({ rowCount: 1 });
  expect(await repo.unlinkSource('p', 'c')).toBe(true);
  db.query.mockResolvedValueOnce({ rowCount: 0 });
  expect(await repo.unlinkSource('p', 'c')).toBe(false);

  db.query.mockResolvedValueOnce({ rowCount: 0 });
  await repo.setSourceGrant('p', 'c', 'u', true, 'admin');
  expect(db.query.mock.calls.at(-1)[0]).toContain('INSERT INTO project_source_grants');

  db.query.mockResolvedValueOnce({ rowCount: 1 });
  await repo.setSourceGrant('p', 'c', 'u', false, 'admin');
  expect(db.query.mock.calls.at(-1)[0]).toContain('DELETE FROM project_source_grants');
});

it('evaluates project creation and source access assertions', async () => {
  expect(await repo.canCreateInProject('p', null)).toBe(false);
  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  expect(await repo.canCreateInProject('p', { id: 'a', role: 'admin' })).toBe(true);
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await repo.canCreateInProject('p', { id: 'u', role: 'editor' })).toBe(false);

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await expect(repo.assertCanCreateInProject('p', { id: 'u', role: 'editor' }))
    .resolves.toBeUndefined();

  await expect(repo.assertCanUseProjectSource('p', 'c', null))
    .rejects.toMatchObject({ statusCode: 403 });
  db.query.mockResolvedValueOnce({ rows: [] });
  await expect(repo.assertCanUseProjectSource('p', 'c', { id: 'u' }))
    .rejects.toMatchObject({ statusCode: 403 });
  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await expect(repo.assertCanUseProjectSource('p', 'c', { id: 'u' }))
    .resolves.toBeUndefined();
});
