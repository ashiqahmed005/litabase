import { describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(),
}));
vi.mock('../../js/core/http.js', () => ({ Http: http }));

import { SampleService } from '../../js/services/sample.service.js';

describe('SampleService', () => {
  it('uses the admin sample lifecycle endpoints', async () => {
    http.post.mockResolvedValue({});
    http.delete.mockResolvedValue({});

    await SampleService.open();
    await SampleService.reset();
    await SampleService.remove();

    expect(http.post).toHaveBeenNthCalledWith(1, '/sample', {});
    expect(http.post).toHaveBeenNthCalledWith(2, '/sample/reset', {});
    expect(http.delete).toHaveBeenCalledWith('/sample');
  });
});
