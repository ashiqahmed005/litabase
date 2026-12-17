import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from '../../js/framework/events.js';
import { QueriesFeature } from '../../js/features/queries.js';

const mocks = vi.hoisted(() => ({
  enter: null,
  items$: null,
  debounce: null,
  listMount: vi.fn(),
  listDestroy: vi.fn(),
  toastError: vi.fn(),
  modalConfirm: vi.fn(),
  list: vi.fn(),
}));

vi.mock('../../js/framework/signal.js', () => ({
  signal: initial => {
    let value = initial;
    return {
      get: () => value,
      set: next => { value = next; mocks.items$ = next; },
    };
  },
}));
vi.mock('../../js/core/router.js', () => ({ Router: { onEnter: (_page, fn) => { mocks.enter = fn; } } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: mocks.toastError } }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { confirm: mocks.modalConfirm } }));
vi.mock('../../js/core/utils.js', () => ({
  Utils: {
    debounce: fn => (...args) => {
      mocks.debounce = () => fn(...args);
    },
  },
}));
vi.mock('../../js/components/QueryList.js', () => ({
  QueryList: class {
    constructor(props) { this.props = props; }
    mount() { mocks.listMount(this); }
    destroy() { mocks.listDestroy(); }
  },
}));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { list: mocks.list, delete: vi.fn() } }));

const queries = [
  { id: 1, name: 'Monthly Revenue', description: 'Sales totals', connection_name: 'Warehouse' },
  { id: 2, name: 'Active Customers', description: 'Customer counts', connection_name: 'CRM' },
];

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('QueriesFeature search regressions', () => {
  beforeEach(() => {
    document.body.innerHTML = '<input id="queries-search"><div id="queries-list"></div>';
    mocks.items$ = null;
    mocks.enter = null;
    mocks.debounce = null;
    mocks.listMount.mockClear();
    mocks.listDestroy.mockClear();
    mocks.toastError.mockClear();
    mocks.modalConfirm.mockClear();
    mocks.list.mockReset().mockResolvedValue(queries);
    QueriesFeature.init();
  });

  afterEach(() => { document.body.innerHTML = ''; });

  it('filters saved queries on search, trims whitespace, and restores all on clear', async () => {
    await mocks.enter();
    await flushPromises();
    const input = document.getElementById('queries-search');

    input.value = '  revenue  ';
    input.dispatchEvent(new Event('input'));
    mocks.debounce();
    expect(mocks.items$).toEqual([queries[0]]);

    input.value = '';
    input.dispatchEvent(new Event('input'));
    mocks.debounce();
    expect(mocks.items$).toEqual(queries);
  });

  it('does not apply a queued stale search after a page reload refreshes the list', async () => {
    await mocks.enter();
    await flushPromises();

    const input = document.getElementById('queries-search');
    input.value = 'revenue';
    input.dispatchEvent(new Event('input'));
    input.value = '';

    Events.emit('query:saved');
    await flushPromises();
    mocks.debounce();

    expect(mocks.items$).toEqual(queries);
  });
});
