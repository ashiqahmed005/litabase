import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from '../../js/framework/events.js';
import { ModelsFeature } from '../../js/features/models.js';

const mocks = vi.hoisted(() => ({
  enter: null,
  items$: null,
  loadError: null,
  itemSignal: null,
  errorSignal: null,
  debounce: null,
  listMount: vi.fn(),
  listDestroy: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  modalConfirm: vi.fn(),
  list: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../../js/framework/signal.js', () => {
  let signalCount = 0;
  return { signal: initial => {
    let value = initial;
    const key = signalCount++ === 0 ? 'items$' : 'loadError';
    const signal = {
      get: () => value,
      set: next => { value = next; mocks[key] = next; },
    };
    mocks[signalCount === 1 ? 'itemSignal' : 'errorSignal'] = signal;
    return signal;
  } };
});
vi.mock('../../js/core/router.js', () => ({ Router: { onEnter: (_page, fn) => { mocks.enter = fn; } } }));
vi.mock('../../js/core/store.js', () => ({ Store: { getUser: () => ({ id: 'editor-1', role: 'editor' }) } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { confirm: mocks.modalConfirm } }));
vi.mock('../../js/core/utils.js', () => ({
  Utils: {
    debounce: fn => (...args) => {
      mocks.debounce = () => fn(...args);
    },
  },
}));
vi.mock('../../js/components/ModelList.js', () => ({
  ModelList: class {
    constructor(props) { this.props = props; }
    mount() { mocks.listMount(this); }
    destroy() { mocks.listDestroy(); }
  },
}));
vi.mock('../../js/services/model.service.js', () => ({
  ModelService: { list: mocks.list, delete: mocks.remove },
}));

const models = [
  { id: 'model-1', name: 'Monthly Revenue', description: 'Sales totals', connection_name: 'Warehouse' },
  { id: 'model-2', name: 'Active Customers', description: 'Customer counts', connection_name: 'CRM' },
];

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('ModelsFeature', () => {
  beforeEach(() => {
    document.body.innerHTML = '<input id="models-search"><div id="models-list"></div>';
    mocks.items$ = null;
    mocks.loadError = null;
    mocks.itemSignal.set(null);
    mocks.errorSignal.set(null);
    mocks.enter = null;
    mocks.debounce = null;
    mocks.listMount.mockClear();
    mocks.listDestroy.mockClear();
    mocks.toastError.mockClear();
    mocks.toastSuccess.mockClear();
    mocks.modalConfirm.mockClear();
    mocks.list.mockReset().mockResolvedValue(models);
    mocks.remove.mockReset().mockResolvedValue(undefined);
    ModelsFeature.init();
  });

  afterEach(() => { document.body.innerHTML = ''; });

  it('filters data models on search, trims whitespace, and restores all on clear', async () => {
    await mocks.enter();
    await flushPromises();
    const input = document.getElementById('models-search');

    input.value = '  revenue  ';
    input.dispatchEvent(new Event('input'));
    mocks.debounce();
    expect(mocks.items$).toEqual([models[0]]);

    input.value = '';
    input.dispatchEvent(new Event('input'));
    mocks.debounce();
    expect(mocks.items$).toEqual(models);
  });

  it('opens a selected data model in the editor', async () => {
    const handler = vi.fn();
    const off = Events.on('model:open', handler);
    try {
      await mocks.enter();
      await flushPromises();
      const { props } = mocks.listMount.mock.calls.at(-1)[0];
      expect(props).toMatchObject({ currentUserId: 'editor-1', isAdmin: false });
      props.onOpen('model-1');
      expect(handler).toHaveBeenCalledWith({ id: 'model-1' });
    } finally { off(); }
  });

  it('deletes a data model only after confirmation', async () => {
    await mocks.enter();
    await flushPromises();
    mocks.listMount.mock.calls.at(-1)[0].props.onDelete('model-1');

    expect(mocks.modalConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Delete Data Model', confirmLabel: 'Delete',
    }));
    const { onConfirm } = mocks.modalConfirm.mock.calls.at(-1)[0];
    await onConfirm();
    expect(mocks.remove).toHaveBeenCalledWith('model-1');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Data model deleted');
  });

  it('ignores an older list response that resolves after a newer refresh', async () => {
    let resolveOlder;
    let resolveNewer;
    mocks.list
      .mockImplementationOnce(() => new Promise(resolve => { resolveOlder = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNewer = resolve; }));

    const older = mocks.enter();
    const newer = mocks.enter();
    resolveNewer([models[1]]);
    await newer;
    resolveOlder([models[0]]);
    await older;

    expect(mocks.itemSignal.get()).toEqual([models[1]]);
  });

  it('applies the current search after a pending list request completes', async () => {
    let resolveList;
    mocks.list.mockImplementation(() => new Promise(resolve => { resolveList = resolve; }));
    const loading = mocks.enter();
    const input = document.getElementById('models-search');
    input.value = 'revenue';
    input.dispatchEvent(new Event('input'));
    mocks.debounce();

    resolveList(models);
    await loading;
    expect(mocks.itemSignal.get()).toEqual([models[0]]);
  });

  it('shows a persistent error and offers a retry after the first load fails', async () => {
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    await mocks.enter();
    expect(mocks.errorSignal.get()).toBe('Could not load data models. Try again.');
    expect(mocks.itemSignal.get()).toEqual([]);

    const { props } = mocks.listMount.mock.calls.at(-1)[0];
    mocks.list.mockResolvedValueOnce(models);
    await props.onRetry();
    expect(mocks.errorSignal.get()).toBeNull();
    expect(mocks.itemSignal.get()).toEqual(models);
  });
});
