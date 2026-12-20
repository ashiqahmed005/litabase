import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock('../../js/core/http.js', () => ({ Http: { get, post, put, delete: del } }));

import { ModelService } from '../../js/services/model.service.js';

describe('ModelService', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    put.mockReset();
    del.mockReset();
  });

  it('uses the data models API for CRUD operations', () => {
    const data = { name: 'Monthly Revenue', connection_id: 'connection-1', sql_text: 'SELECT 1' };
    ModelService.list();
    ModelService.get('model-1');
    ModelService.create(data);
    ModelService.update('model-1', { name: 'Updated' });
    ModelService.delete('model-1');

    expect(get).toHaveBeenNthCalledWith(1, '/models');
    expect(get).toHaveBeenNthCalledWith(2, '/models/model-1');
    expect(post).toHaveBeenCalledWith('/models', data);
    expect(put).toHaveBeenCalledWith('/models/model-1', { name: 'Updated' });
    expect(del).toHaveBeenCalledWith('/models/model-1');
  });
});
