import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../js/core/http.js', () => ({ Http: mocks }));

import { AlertService } from '../../js/services/alert.service.js';

describe('AlertService', () => {
  beforeEach(() => {
    Object.values(mocks).forEach(mock => mock.mockReset());
  });

  it('uses the alerts API for list, create, update and delete', () => {
    const config = { name: 'Revenue low', query_id: 'q1' };
    AlertService.list();
    AlertService.create(config);
    AlertService.update('a1', { is_active: false });
    AlertService.delete('a1');

    expect(mocks.get).toHaveBeenCalledWith('/alerts');
    expect(mocks.post).toHaveBeenCalledWith('/alerts', config);
    expect(mocks.put).toHaveBeenCalledWith('/alerts/a1', { is_active: false });
    expect(mocks.delete).toHaveBeenCalledWith('/alerts/a1');
  });
});
