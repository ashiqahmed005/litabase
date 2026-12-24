import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '../../js/framework/signal.js';

vi.mock('sortablejs', () => ({ default: { create: vi.fn(() => ({ destroy: vi.fn() })) } }));

import Sortable from 'sortablejs';
import { Charts } from '../../js/charts/charts.js';
import { WidgetGrid } from '../../js/components/WidgetGrid.js';

const widget = (overrides = {}) => ({
  id: 'w1', title: 'Revenue', query_id: 'q1', chart_type: 'metric',
  chart_config: { y_column: 'revenue' }, position: { order: 0, size: 'md' },
  ...overrides,
});

function mountGrid(widgets, props = {}) {
  const widgets$ = signal(widgets);
  const handlers = {
    onEdit: vi.fn(), onDelete: vi.fn(), onRefresh: vi.fn(),
    onResize: vi.fn(), onReorder: vi.fn(), onLoadData: vi.fn(),
  };
  const grid = new WidgetGrid({ widgets$, readOnly: false, ...handlers, ...props });
  grid.mount(document.getElementById('root'));
  return { grid, widgets$, handlers };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  Sortable.create.mockClear();
});

describe('WidgetGrid cards', () => {
  it('labels and renders text and metric cards safely with card-type hooks', () => {
    const { grid } = mountGrid([
      widget({ id: 'text-1', title: null, chart_type: 'text', chart_config: { content: '<b>Note</b>' } }),
      widget({ id: 'metric-1', title: null }),
    ]);
    const textCard = document.querySelector('[data-widget-id="text-1"]');
    const metricCard = document.querySelector('[data-widget-id="metric-1"]');
    expect(textCard.dataset.cardType).toBe('text');
    expect(textCard.className).toContain('widget-card--text');
    expect(textCard.querySelector('.widget-title-text').textContent).toBe('Note');
    expect(metricCard.dataset.cardType).toBe('metric');
    expect(metricCard.querySelector('.widget-title-text').textContent).toBe('KPI');
    grid.destroy();
  });

  it('removes refresh/revisions for text cards and offers Move earlier/later reorder actions', () => {
    const { grid, handlers } = mountGrid([
      widget({ id: 'a', chart_type: 'text', chart_config: { content: 'A' } }),
      widget({ id: 'b' }),
    ], { onReview: vi.fn() });
    let menu = document.querySelector('[data-widget-id="a"] .widget-menu');
    menu.querySelector('.widget-menu-btn').click();
    expect([...menu.querySelectorAll('.widget-menu-item')].map(el => el.textContent))
      .toEqual(['Edit', 'Move later', 'Remove']);
    [...menu.querySelectorAll('.widget-menu-item')].find(el => el.textContent === 'Move later').click();
    expect(handlers.onReorder).toHaveBeenCalledWith('a', 1);

    menu = document.querySelector('[data-widget-id="b"] .widget-menu');
    menu.querySelector('.widget-menu-btn').click();
    expect([...menu.querySelectorAll('.widget-menu-item')].map(el => el.textContent))
      .toEqual(['Refresh', 'Revisions', 'Edit', 'Move earlier', 'Remove']);
    grid.destroy();
  });

  it('supports keyboard menu navigation and returns focus to the menu button', () => {
    const { grid } = mountGrid([widget()]);
    const menu = document.querySelector('[data-widget-id="w1"] .widget-menu');
    const button = menu.querySelector('.widget-menu-btn');
    button.focus();

    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(menu.classList.contains('open')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);

    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(menu.classList.contains('open')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);

    button.click();
    expect(menu.classList.contains('open')).toBe(true);
    document.body.click();
    expect(menu.classList.contains('open')).toBe(false);
    grid.destroy();
  });

  it('shows only refresh for viewers on query cards and no controls for text cards', () => {
    const { grid } = mountGrid([
      widget({ id: 'a', chart_type: 'text', chart_config: { content: 'A' } }),
      widget({ id: 'b' }),
    ], { readOnly: true });
    expect(document.querySelector('[data-widget-id="a"] .widget-menu')).toBeNull();
    expect(document.querySelector('.widget-resize-handle')).toBeNull();
    const refresh = document.querySelector('[data-widget-id="b"] .widget-card-header button');
    expect(refresh.textContent).toBe('Refresh');
    refresh.click();
    expect(grid.props.onRefresh).toHaveBeenCalledWith('b');
    grid.destroy();
  });

  it('supports keyboard resize with focusable handle and clamped arrows', () => {
    const { grid, handlers } = mountGrid([widget({ position: { order: 0, size: 'md', h: 300 } })]);
    const handle = document.querySelector('.widget-resize-handle');
    expect(handle.getAttribute('role')).toBe('button');
    expect(handle.tabIndex).toBe(0);
    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    handle.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    expect(handlers.onResize).toHaveBeenLastCalledWith('w1', { cols: 7, h: 300 });
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(handlers.onResize).toHaveBeenLastCalledWith('w1', { cols: 6, h: 320 });
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(handlers.onResize).toHaveBeenLastCalledWith('w1', { cols: 5, h: 300 });
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(handlers.onResize).toHaveBeenCalledTimes(3);
    grid.destroy();
  });

  it('restores keyboard focus to the same card resize handle after a rerender', async () => {
    const { grid, widgets$ } = mountGrid([widget({ position: { order: 0, size: 'md', h: 300 } })]);
    grid.props.onResize = vi.fn((id, patch) => {
      widgets$.set([widget({ position: { order: 0, size: 'md', ...patch } })]);
    });
    const handle = document.querySelector('.widget-resize-handle');
    handle.focus();
    expect(document.activeElement).toBe(handle);
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('.widget-resize-handle')).not.toBe(handle));
    const nextHandle = document.querySelector('.widget-resize-handle');
    expect(document.activeElement).toBe(nextHandle);
    grid.destroy();
  });

  it('creates Sortable only for editable grids', () => {
    const first = mountGrid([widget()]);
    expect(Sortable.create).toHaveBeenCalledTimes(1);
    first.grid.destroy();

    mountGrid([widget()], { readOnly: true });
    expect(Sortable.create).toHaveBeenCalledTimes(1);
  });

  it('invalidates pending chart renders when refreshing and destroying widgets', () => {
    const unregister = vi.spyOn(Charts, 'unregisterWidgetChart');
    const { grid } = mountGrid([widget()]);
    const refreshRef = { instance: { destroy: vi.fn() }, _renderToken: 4 };
    grid._charts.set('w1', refreshRef);
    grid.refreshWidget('w1');
    expect(refreshRef._renderToken).toBe(5);
    expect(refreshRef.instance.destroy).toHaveBeenCalled();
    expect(unregister).toHaveBeenCalledWith(refreshRef);

    const destroyRef = { instance: null, _renderToken: 2 };
    grid._charts.set('w1', destroyRef);
    grid.destroy();
    expect(destroyRef._renderToken).toBe(3);
    expect(unregister).toHaveBeenCalledWith(destroyRef);
    unregister.mockRestore();
  });
});
