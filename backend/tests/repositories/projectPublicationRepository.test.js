jest.mock('../../src/db');
const db = require('../../src/db');
const repo = require('../../src/repositories/projectPublicationRepository');

beforeEach(() => jest.clearAllMocks());

it('allows project members or installation admins to read only published project dashboards', () => {
  const sql = repo.memberPublicationAccessSql('d', '$1');
  expect(sql).toContain('project_dashboard_publications');
  expect(sql).toContain("pu.role='admin'");
  expect(sql).toContain('project_members');
  expect(sql).toContain('NOT pu.suspended');
  expect(sql).toContain('pdp.project_id=d.project_id');
});

it('returns project publication state with direct dashboard guests as a separate path', async () => {
  const directViewers = [{ user_id: 'viewer', name: 'Viewer', email: 'viewer@example.test' }];
  db.query.mockResolvedValue({ rows: [{ dashboard_id: 'd1', name: 'Sales', published_at: null, direct_viewers: directViewers }] });
  const rows = await repo.list('p1');
  expect(rows).toEqual([{ dashboard_id: 'd1', name: 'Sales', published_at: null,
    direct_viewers: directViewers, published: false }]);
  expect(db.query.mock.calls[0][0]).toContain('dashboard_grants');
  expect(db.query.mock.calls[0][1]).toEqual(['p1']);
});

it('requires a valid pinned data revision and acting admin source access before publication', async () => {
  const client = { query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ id: 'w1' }] }) };
  await expect(repo.assertPublishable('p1', 'd1', 'admin', client)).rejects.toMatchObject({ statusCode: 403 });
  expect(client.query.mock.calls[0][0]).toContain('project_source_grants');
  expect(client.query.mock.calls[0][0]).toContain("COALESCE(w.chart_type, 'table')<>'text'");
  expect(client.query.mock.calls[0][1]).toEqual(['d1', 'p1', 'admin']);
});

it('locks the dashboard and rejects a stale review snapshot before creating a publication', async () => {
  const client = { query: jest.fn()
    .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 'd1', project_id: 'p1' }] })
    .mockResolvedValueOnce({ rows: [{ snapshot_hash: 'current' }] }) };
  await expect(repo.publish('p1', 'd1', 'admin', 'stale', client)).rejects.toMatchObject({ statusCode: 409 });
  expect(client.query.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(client.query).toHaveBeenCalledTimes(2);
});

it('fails closed when the dashboard belongs to another project', async () => {
  const client = { query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ project_id: 'p2' }] }) };
  await expect(repo.withdraw('p1', 'd1', client)).rejects.toMatchObject({ statusCode: 404 });
  expect(client.query).toHaveBeenCalledTimes(1);
});
