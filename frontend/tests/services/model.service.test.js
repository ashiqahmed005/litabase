import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock('../../js/core/http.js', () => ({ Http: { get, post, put, delete: del } }));

import { ModelService } from '../../js/services/model.service.js';
import { Store } from '../../js/core/store.js';

describe('ModelService', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    put.mockReset();
    del.mockReset();
    Store.setActiveProjectId(null);
  });

  it('uses the data models API for legacy CRUD operations', () => {
    const data = { name: 'Monthly Revenue', connection_id: 'connection-1', sql_text: 'SELECT 1' };
    ModelService.list();
    ModelService.get('model-1');
    ModelService.create(data);
    ModelService.update('model-1', { name: 'Updated' });
    ModelService.delete('model-1');

    expect(get).toHaveBeenNthCalledWith(1, '/models?scope=legacy');
    expect(get).toHaveBeenNthCalledWith(2, '/models/model-1');
    expect(post).toHaveBeenCalledWith('/models', data);
    expect(put).toHaveBeenCalledWith('/models/model-1', { name: 'Updated' });
    expect(del).toHaveBeenCalledWith('/models/model-1');
  });

  it('scopes model lists and creations to the active project', () => {
    Store.setActiveProjectId('project-1');
    ModelService.list();
    ModelService.create({ name: 'Monthly Revenue', connection_id: 'connection-1', sql_text: 'SELECT 1' });

    expect(get).toHaveBeenCalledWith('/models?project_id=project-1');
    expect(post).toHaveBeenCalledWith('/models', expect.objectContaining({ project_id: 'project-1' }));
  });
});
