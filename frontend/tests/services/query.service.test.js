import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
vi.mock('../../js/core/http.js', () => ({ Http: { get, post } }));

import { QueryService } from '../../js/services/query.service.js';

describe('QueryService parameter payloads', () => {
  beforeEach(() => { get.mockReset(); post.mockReset(); });

  it('requests the current user query history endpoint', () => {
    QueryService.history();
    expect(get).toHaveBeenCalledWith('/queries/history');
  });

  it('preserves the existing ad-hoc run request when no parameters are provided', () => {
    const signal = new AbortController().signal;
    QueryService.run('connection-1', 'SELECT 1', signal);

    expect(post).toHaveBeenCalledWith('/queries/run', { connection_id: 'connection-1', sql: 'SELECT 1' }, signal);
  });

  it('sends ad-hoc parameters as a separate JSON field', () => {
    const parameters = ['North', 7, true, null];
    QueryService.run('connection-1', 'SELECT $1, $2, $3, $4', undefined, parameters);

    expect(post).toHaveBeenCalledWith('/queries/run', {
      connection_id: 'connection-1', sql: 'SELECT $1, $2, $3, $4', parameters,
    }, undefined);
  });

  it('includes parameters for direct saved-query runs without changing widget requests', () => {
    QueryService.runSaved('query-1', 'widget-1');
    expect(post).toHaveBeenLastCalledWith('/queries/query-1/run', { widget_id: 'widget-1' });

    QueryService.runSaved('query-1', undefined, [7]);
    expect(post).toHaveBeenLastCalledWith('/queries/query-1/run', { parameters: [7] });
  });

  it('keeps dashboard filters on widget runs', () => {
    const filters = [{ column: 'region', op: 'eq', values: ['North'] }];
    QueryService.runSaved('query-1', 'widget-1', filters);

    expect(post).toHaveBeenLastCalledWith('/queries/query-1/run', {
      widget_id: 'widget-1', filters,
    });
  });
});
