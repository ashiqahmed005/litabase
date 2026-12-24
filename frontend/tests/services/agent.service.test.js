import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../js/core/http.js', () => ({ Http: mocks }));

import { AgentService } from '../../js/services/agent.service.js';

describe('AgentService', () => {
  beforeEach(() => {
    Object.values(mocks).forEach(mock => mock.mockReset());
  });

  it('uses the agents API for catalog, list, create, enable, and revoke', () => {
    const create = { name: 'Ops assistant', project_id: 'p1', tools: ['get_project_context'] };
    const enable = { reviewed: true, ttl_seconds: 86400 };

    AgentService.catalog();
    AgentService.list();
    AgentService.create(create);
    AgentService.enable('grant/1', enable);
    AgentService.revoke('grant/1');

    expect(mocks.get).toHaveBeenCalledWith('/agents/catalog');
    expect(mocks.get).toHaveBeenCalledWith('/agents');
    expect(mocks.post).toHaveBeenCalledWith('/agents', create);
    expect(mocks.post).toHaveBeenCalledWith('/agents/grant%2F1/enable', enable);
    expect(mocks.delete).toHaveBeenCalledWith('/agents/grant%2F1');
  });
});
