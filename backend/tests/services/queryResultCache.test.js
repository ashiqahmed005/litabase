const cache = require('../../src/services/queryResultCache');

const identity = overrides => ({
  userId: 'user-1',
  sourceId: 'source-1',
  queryId: 'query-1',
  revisionId: 'revision-1',
  source: {
    type: 'postgres', host: 'db.local', port: 5432, database_name: 'analytics',
    username: 'reader', password_encrypted: 'encrypted-secret', ssl_enabled: true,
  },
  sql: 'SELECT amount FROM orders WHERE region = $1',
  values: ['North'],
  ...overrides,
});

describe('saved query result cache', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    cache.clear();
  });

  afterEach(() => {
    cache.clear();
    jest.useRealTimers();
  });

  it('returns a copy on a hit and expires entries after the configured TTL', async () => {
    const load = jest.fn().mockResolvedValue({ columns: ['amount'], rows: [[12]], rowCount: 1 });
    const first = await cache.runCachedQuery(identity(), load);
    first.result.rows[0][0] = 999;

    const hit = await cache.runCachedQuery(identity(), load);
    expect(first.cacheHit).toBe(false);
    expect(hit).toEqual({
      result: { columns: ['amount'], rows: [[12]], rowCount: 1 },
      cacheHit: true,
    });
    expect(load).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(cache.TTL_MS);
    const expired = await cache.runCachedQuery(identity(), load);
    expect(expired.cacheHit).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['another user', { userId: 'user-2' }],
    ['another source', { sourceId: 'source-2' }],
    ['another query revision', { revisionId: 'revision-2' }],
    ['another SQL statement', { sql: 'SELECT customer FROM orders WHERE region = $1' }],
    ['another parameter value', { values: ['South'] }],
    ['a rotated source credential', { source: { ...identity().source, password_encrypted: 'rotated-secret' } }],
  ])('does not share a cached result with %s', async (_label, changes) => {
    const load = jest.fn().mockResolvedValue({ columns: ['amount'], rows: [[12]], rowCount: 1 });
    await cache.runCachedQuery(identity(), load);

    const result = await cache.runCachedQuery(identity(changes), load);
    expect(result.cacheHit).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not cache failed or truncated executions', async () => {
    const rejected = jest.fn().mockRejectedValue(new Error('source unavailable'));
    await expect(cache.runCachedQuery(identity(), rejected)).rejects.toThrow('source unavailable');
    await expect(cache.runCachedQuery(identity(), rejected)).rejects.toThrow('source unavailable');
    expect(rejected).toHaveBeenCalledTimes(2);

    const truncated = jest.fn().mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1, truncated: true });
    await cache.runCachedQuery(identity(), truncated);
    await cache.runCachedQuery(identity(), truncated);
    expect(truncated).toHaveBeenCalledTimes(2);
  });

  it('does not cache a result larger than the memory budget', async () => {
    const oversized = jest.fn().mockResolvedValue({
      columns: ['payload'], rows: [['x'.repeat(cache.MAX_BYTES + 1)]], rowCount: 1,
    });
    await cache.runCachedQuery(identity(), oversized);
    await cache.runCachedQuery(identity(), oversized);
    expect(oversized).toHaveBeenCalledTimes(2);
  });

  it('keeps byte accounting correct when identical cache misses finish concurrently', async () => {
    const resolveLoads = [];
    const loadLarge = () => new Promise(resolve => resolveLoads.push(resolve));
    const first = cache.runCachedQuery(identity(), loadLarge);
    const second = cache.runCachedQuery(identity(), loadLarge);
    const largeResult = { columns: ['payload'], rows: [['x'.repeat(5_100_000)]], rowCount: 1 };
    resolveLoads[0](largeResult);
    resolveLoads[1](largeResult);
    await Promise.all([first, second]);

    await cache.runCachedQuery(identity({ queryId: 'small-query' }), async () => ({
      columns: ['payload'], rows: [['x'.repeat(400_000)]], rowCount: 1,
    }));
    const shouldNotRun = jest.fn();
    const hit = await cache.runCachedQuery(identity(), shouldNotRun);

    expect(hit.cacheHit).toBe(true);
    expect(shouldNotRun).not.toHaveBeenCalled();
  });

  it('evicts the least recently used entry when the entry cap is reached', async () => {
    const load = jest.fn(async () => ({ columns: ['n'], rows: [[1]], rowCount: 1 }));
    for (let index = 0; index < cache.MAX_ENTRIES; index += 1) {
      await cache.runCachedQuery(identity({ queryId: `query-${index}` }), load);
    }
    await cache.runCachedQuery(identity({ queryId: 'query-0' }), load);
    await cache.runCachedQuery(identity({ queryId: 'query-overflow' }), load);
    await cache.runCachedQuery(identity({ queryId: 'query-1' }), load);
    expect(load).toHaveBeenCalledTimes(cache.MAX_ENTRIES + 2);
  });
});
