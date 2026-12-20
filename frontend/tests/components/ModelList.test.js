import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '../../js/framework/signal.js';
import { ModelList } from '../../js/components/ModelList.js';

beforeEach(() => { document.body.innerHTML = '<div id="root"></div>'; });

describe('ModelList', () => {
  it('renders model details as text and exposes labelled actions', () => {
    const items$ = signal([{
      id: 'model-1',
      name: '<Monthly Revenue>',
      description: 'Sales totals',
      connection_name: 'Warehouse',
      fields: ['month', 'revenue'],
      updated_at: '2026-12-20T08:30:00.000Z',
      created_by: 'editor-1',
    }, {
      id: 'model-2',
      name: 'Shared Model',
      description: 'Owned by a colleague',
      connection_name: 'Warehouse',
      fields: [],
      updated_at: '2026-12-20T08:30:00.000Z',
      created_by: 'editor-2',
    }]);
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const list = new ModelList({ items$, currentUserId: 'editor-1', isAdmin: false, onOpen, onDelete });
    list.mount(document.getElementById('root'));

    expect(document.querySelector('script')).toBeNull();
    expect(document.body.textContent).toContain('<Monthly Revenue>');
    expect(document.body.textContent).toContain('Sales totals');
    expect(document.body.textContent).toContain('Warehouse');
    expect(document.body.textContent).toContain('2 fields');
    document.querySelector('[aria-label="Open <Monthly Revenue> in Editor"]').click();
    document.querySelector('[aria-label="Delete <Monthly Revenue>"]').click();
    expect(onOpen).toHaveBeenCalledWith('model-1');
    expect(onDelete).toHaveBeenCalledWith('model-1');
    expect(document.querySelector('[aria-label="Delete Shared Model"]')).toBeNull();
    expect(document.querySelector('[aria-label="Open Shared Model in Editor"]')).not.toBeNull();
    list.destroy();
  });

  it('lets administrators delete models owned by others', () => {
    const items$ = signal([{
      id: 'model-2', name: 'Shared Model', created_by: 'editor-2', fields: [],
    }]);
    const onDelete = vi.fn();
    const list = new ModelList({ items$, currentUserId: 'admin-1', isAdmin: true, onOpen: vi.fn(), onDelete });
    list.mount(document.getElementById('root'));

    document.querySelector('[aria-label="Delete Shared Model"]').click();
    expect(onDelete).toHaveBeenCalledWith('model-2');
    list.destroy();
  });

  it('shows an empty state when no models are available', async () => {
    const list = new ModelList({ items$: signal([]), onOpen: vi.fn(), onDelete: vi.fn() });
    list.mount(document.getElementById('root'));
    await Promise.resolve();
    expect(document.body.textContent).toContain('No data models yet');
    list.destroy();
  });

  it('shows a persistent retry action after a failed list request', () => {
    const retry = vi.fn();
    const list = new ModelList({
      items$: signal([]),
      loadError$: signal('Could not load data models. Try again.'),
      onOpen: vi.fn(), onDelete: vi.fn(), onRetry: retry,
    });
    list.mount(document.getElementById('root'));

    expect(document.querySelector('[role="alert"]').textContent).toContain('Could not load data models');
    document.querySelector('button').click();
    expect(retry).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain('No data models yet');
    list.destroy();
  });
});
