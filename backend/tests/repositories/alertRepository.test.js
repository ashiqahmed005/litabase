jest.mock('../../src/db');

const db = require('../../src/db');
const repo = require('../../src/repositories/alertRepository');

beforeEach(() => jest.clearAllMocks());

describe('alertRepository', () => {
  it('scopes editor lists to their creator and omits owner email', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.findAll({ id: 'editor-1', role: 'editor' });
    expect(db.query.mock.calls[0][0]).toContain('WHERE a.created_by=$1');
    expect(db.query.mock.calls[0][0]).not.toContain('owner_email');
    expect(db.query.mock.calls[0][1]).toEqual(['editor-1']);
  });

  it('pins the newest authorized query revision on creation', async () => {
    db.query.mockResolvedValue({ rows: [{ id: 'alert-1' }] });
    await repo.create({
      name: 'Revenue low', queryId: 'query-1', columnName: 'revenue', operator: 'lt',
      threshold: 100, cronExpression: '0 * * * *', createdBy: 'editor-1', admin: false,
    });
    const [sql, values] = db.query.mock.calls[0];
    expect(sql).toContain('MAX(latest.revision)');
    expect(sql).toContain('connection_grants');
    expect(sql).toContain('q.created_by=$7 OR $8');
    expect(values).toEqual(['Revenue low', 'query-1', 'revenue', 'lt', 100, '0 * * * *', 'editor-1', false, true]);
  });

  it('updates and deletes only an owner or admin', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'alert-1' }] }).mockResolvedValueOnce({ rowCount: 0 });
    await repo.update('alert-1', { userId: 'editor-1', admin: false, isActive: false });
    expect(db.query.mock.calls[0][0]).toContain('created_by=$9');
    expect(db.query.mock.calls[0][0]).toContain('last_triggered=CASE');
    expect(await repo.remove('alert-1', 'editor-2', false)).toBe(false);
    expect(db.query.mock.calls[1][0]).toContain('created_by=$2');
  });

  it('loads pinned SQL only when the owner remains active and retains source access', async () => {
    db.query.mockResolvedValue({ rows: [{ alert_id: 'alert-1' }] });
    await repo.findByIdForExecution('alert-1');
    const sql = db.query.mock.calls[0][0];
    expect(sql).toContain('r.id=a.revision_id');
    expect(sql).toContain('a.updated_at::text AS updated_at');
    expect(sql).toContain('NOT u.suspended');
    expect(sql).toContain("u.role IN ('admin','editor')");
    expect(sql).toContain('connection_grants');
  });

  it('claims a scheduled occurrence at most once and records state only for that occurrence', async () => {
    db.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 1 });
    const scheduledFor = new Date('2026-12-20T12:00:00Z');
    expect(await repo.claimScheduledRun('alert-1', scheduledFor, 'token-1')).toBe(true);
    expect(db.query.mock.calls[0][0]).toContain('last_scheduled_for < $2');
    expect(db.query.mock.calls[0][0]).toContain('run_claim_token IS NULL OR run_claimed_until < NOW()');
    expect(db.query.mock.calls[0][1]).toEqual(['alert-1', scheduledFor, 'token-1']);
    expect(await repo.recordEvaluation({ alert_id: 'alert-1', updated_at: 'revision-stamp' }, true, scheduledFor, 'token-1')).toBe(true);
    expect(db.query.mock.calls[1][0]).toContain('last_scheduled_for=$4');
    expect(db.query.mock.calls[1][0]).toContain('run_claim_token=$5');
    expect(db.query.mock.calls[1][0]).toContain('updated_at::text=$3');
  });

  it('renews an in-flight claim only while its token is still current', async () => {
    db.query.mockResolvedValue({ rowCount: 1 });
    expect(await repo.renewScheduledRun('alert-1', 'token-1')).toBe(true);
    expect(db.query.mock.calls[0][0]).toContain('run_claim_token=$2');
    expect(db.query.mock.calls[0][0]).toContain('run_claimed_until > NOW()');
    expect(db.query.mock.calls[0][0]).toContain("INTERVAL '5 minutes'");
  });
});
