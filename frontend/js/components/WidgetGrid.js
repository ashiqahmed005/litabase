// ===== WidgetGrid component =====
// props: { widgets$, onDelete, onEdit, onRefresh, onResize, onReorder, onLoadData, density }
//   widgets$    — signal<Widget[]>
//   onDelete    — (widgetId) => void
//   onEdit      — (widget) => void
//   onRefresh   — (widgetId) => void
//   onResize    — (widgetId, { cols, h }) => void
//   onReorder   — (widgetId, newIndex) => void
//   onLoadData  — (widget, chartsMap) => void  — called after each render
//   density     — '' | '2' | '3' | '4' — uniform column layout; '' = size-based spans
import Sortable from 'sortablejs';
import { Component } from '../framework/component.js';
import { emptyStateEl } from '../ui/states.js';
import { icon } from '../ui/icons.js';
import { h } from '../core/dom.js';
import { Charts } from '../charts/charts.js';

const SIZE_TO_COLS = { sm: 4, md: 6, lg: 12 };
const MIN_COLS = 3;
const MAX_COLS = 12;
const MIN_H = 180;
const MAX_H = 560;

function _normalizeSize(size) {
  return ['sm', 'md', 'lg'].includes(size) ? size : 'md';
}

const _clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export class WidgetGrid extends Component {
  constructor(props) {
    super(props);
    this._charts   = new Map(); // widgetId → { instance: Chart | null }
    this._sortable = null;
    this._onDocClick = (e) => {
      this._closeMenus({ except: e.target?.closest?.('.widget-menu') });
    };
    this._onDocKey = (e) => {
      if (e.key !== 'Escape' || !this._root?.querySelector('.widget-menu.open')) return;
      e.preventDefault();
      this._closeMenus({ restoreFocus: true });
    };
  }

  onMount() {
    this.watch(this.props.widgets$);
    document.addEventListener('click', this._onDocClick);
    document.addEventListener('keydown', this._onDocKey);
    this._postRender();
  }

  // Override update to destroy charts + sortable before swapping DOM.
  update() {
    const active = document.activeElement;
    const focusWidgetId = active?.closest?.('.widget-card')?.dataset.widgetId || null;
    const focusSelector = active?.closest?.('.widget-resize-handle')
      ? '.widget-resize-handle'
      : active?.closest?.('.widget-menu') ? '.widget-menu-btn' : null;
    this._destroyCharts();
    this._sortable?.destroy();
    this._sortable = null;
    super.update();
    this._postRender();
    if (focusWidgetId && focusSelector) {
      const card = [...this._root.querySelectorAll('.widget-card')]
        .find(el => el.dataset.widgetId === focusWidgetId);
      card?.querySelector(focusSelector)?.focus({ preventScroll: true });
    }
  }

  onDestroy() {
    this._destroyCharts();
    this._sortable?.destroy();
    this._sortable = null;
    document.removeEventListener('click', this._onDocClick);
    document.removeEventListener('keydown', this._onDocKey);
  }

  _closeMenus({ restoreFocus = false, except = null } = {}) {
    let restoreTarget = null;
    this._root?.querySelectorAll('.widget-menu.open').forEach(menu => {
      if (except && menu.contains(except)) return;
      const hadFocus = menu.contains(document.activeElement);
      menu.classList.remove('open');
      const button = menu.querySelector('.widget-menu-btn');
      button?.setAttribute('aria-expanded', 'false');
      if (restoreFocus && hadFocus) restoreTarget = button;
    });
    restoreTarget?.focus({ preventScroll: true });
  }

  _openMenu(menuWrap, { focusFirst = false } = {}) {
    this._closeMenus();
    menuWrap.classList.add('open');
    menuWrap.querySelector('.widget-menu-btn')?.setAttribute('aria-expanded', 'true');
    if (focusFirst) {
      menuWrap.querySelector('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    }
  }

  _menuEl(w, size, index, total) {
    const isText = w.chart_type === 'text';
    if (this.props.readOnly) {
      if (isText || !this.props.onRefresh) return null;
      return h('button', { type: 'button', class: 'btn btn-sm', onClick: () => this.props.onRefresh(w.id) }, 'Refresh');
    }
    const sizeSelect = h('select', {
      class: 'select select-sm widget-size-select',
      'aria-label': 'Widget size',
      onChange: (e) => {
        const cols = SIZE_TO_COLS[e.target.value];
        this.props.onResize?.(w.id, { size: e.target.value, cols, h: null });
      },
    },
      h('option', { value: 'sm' }, 'Small'),
      h('option', { value: 'md' }, 'Medium'),
      h('option', { value: 'lg' }, 'Large'),
    );
    sizeSelect.value = size;

    let menuWrap;
    const item = (label, action, extraClass = '') =>
      h('button', {
        type: 'button', class: `widget-menu-item ${extraClass}`, role: 'menuitem',
        onClick: (e) => {
          e.stopPropagation();
          const button = menuWrap.querySelector('.widget-menu-btn');
          this._closeMenus();
          button?.focus({ preventScroll: true });
          action?.();
        },
      }, label);

    const popupId = `widget-menu-pop-${w.id}`;
    const menuButton = h('button', {
      type: 'button', class: 'widget-menu-btn', 'aria-label': 'Widget menu',
      'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': popupId,
      onClick: (e) => {
        e.stopPropagation();
        const willOpen = !menuWrap.classList.contains('open');
        if (willOpen) this._openMenu(menuWrap, { focusFirst: e.detail === 0 });
        else this._closeMenus();
      },
      onKeyDown: (e) => {
        if (e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        this._openMenu(menuWrap, { focusFirst: true });
      },
    }, icon('more', { size: 16 }));

    const menuPop = h('div', {
      class: 'widget-menu-pop', role: 'menu', id: popupId, 'aria-label': 'Widget actions',
      onKeyDown: (e) => {
        if (e.target?.closest?.('select')) return;
        const items = [...menuWrap.querySelectorAll('[role="menuitem"]:not(:disabled)')];
        if (!items.length) return;
        const current = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          items[(current + 1) % items.length].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          items[(current - 1 + items.length) % items.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          items[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          items[items.length - 1].focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this._closeMenus({ restoreFocus: true });
        } else if (e.key === 'Tab') {
          this._closeMenus();
        }
      },
    },
      !this.props.density
        ? h('div', { class: 'widget-menu-size' }, h('span', {}, 'Size'), sizeSelect)
        : null,
      !isText && this.props.onRefresh ? item('Refresh', () => this.props.onRefresh(w.id)) : null,
      !isText && this.props.onReview ? item('Revisions', () => this.props.onReview(w)) : null,
      this.props.onEdit ? item('Edit', () => this.props.onEdit(w)) : null,
      this.props.onReorder && index > 0
        ? item('Move earlier', () => this.props.onReorder(w.id, index - 1))
        : null,
      this.props.onReorder && index < total - 1
        ? item('Move later', () => this.props.onReorder(w.id, index + 1))
        : null,
      item('Remove', () => this.props.onDelete(w.id), 'widget-menu-item--danger'),
    );

    menuWrap = h('div', { class: 'widget-menu' }, menuButton, menuPop);
    return menuWrap;
  }

  _resizeHandleEl(w, card) {
    const layout = w.layout || w.position || {};
    const size = _normalizeSize(layout.size || w.size);
    const startCols = layout.cols || SIZE_TO_COLS[size];
    const grid = () => card.parentElement;
    const trackWidth = () => {
      const g = grid();
      if (!g) return 100;
      const gap = parseFloat(getComputedStyle(g).columnGap || '20') || 20;
      return (g.clientWidth - gap * (MAX_COLS - 1)) / MAX_COLS;
    };
    const contentEl = () => card.querySelector('.widget-content');

    return h('div', {
      class: 'widget-resize-handle',
      role: 'button',
      tabindex: '0',
      'aria-label': `Resize widget. Current width ${_clamp(layout.cols || startCols, MIN_COLS, MAX_COLS)} of 12 columns. Use arrow keys to change width and height.`,
      onKeyDown: (e) => {
        const currentCols = layout.cols || startCols;
        const currentH = Number(layout.h) || contentEl()?.offsetHeight || 280;
        let cols = currentCols;
        let hPx = currentH;
        if (e.key === 'ArrowLeft') cols = _clamp(currentCols - 1, MIN_COLS, MAX_COLS);
        else if (e.key === 'ArrowRight') cols = _clamp(currentCols + 1, MIN_COLS, MAX_COLS);
        else if (e.key === 'ArrowUp') hPx = _clamp(Math.round(currentH) + 20, MIN_H, MAX_H);
        else if (e.key === 'ArrowDown') hPx = _clamp(Math.round(currentH) - 20, MIN_H, MAX_H);
        else return;
        e.preventDefault();
        e.stopPropagation();
        this.props.onResize?.(w.id, { cols, h: hPx });
      },
      onPointerDown: (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const baseW = trackWidth();
        const startContentH = contentEl()?.offsetHeight || 280;
        const currentCols = layout.cols || startCols;
        const onMove = (ev) => {
          const cols = _clamp(Math.round(currentCols + (ev.clientX - startX) / baseW), MIN_COLS, MAX_COLS);
          const hPx = _clamp(Math.round(startContentH + (ev.clientY - startY)), MIN_H, MAX_H);
          card.style.gridColumn = `span ${cols}`;
          const content = contentEl();
          if (content) {
            content.style.minHeight = `${hPx}px`;
            content.style.maxHeight = `${hPx}px`;
          }
          card.classList.add('widget-card--resizing');
        };
        const onUp = (ev) => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          document.body.classList.remove('widget-resizing');
          card.classList.remove('widget-card--resizing');
          const cols = _clamp(Math.round(currentCols + (ev.clientX - startX) / baseW), MIN_COLS, MAX_COLS);
          const hPx = _clamp(Math.round(startContentH + (ev.clientY - startY)), MIN_H, MAX_H);
          this.props.onResize?.(w.id, { cols, h: hPx });
        };
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
        document.body.classList.add('widget-resizing');
      },
    });
  }

  render() {
    const widgets = this.props.widgets$.get();
    const density = this.props.density || '';
    const grid = document.createElement('div');
    grid.className = 'widgets-grid';
    if (density) grid.dataset.density = density;

    if (!widgets.length) {
      const empty = emptyStateEl('connection', 'No widgets yet. Add a widget to get started.');
      empty.style.gridColumn = '1 / -1';
      grid.appendChild(empty);
      return grid;
    }

    widgets.forEach((w, index) => {
      const layout = w.layout || w.position || {};
      const size = _normalizeSize(layout.size || w.size);
      const cardType = w.chart_type || 'table';
      const fallbackTitle = cardType === 'text' ? 'Note' : (cardType === 'metric' ? 'KPI' : 'Widget');
      const title = w.title || w.query_name || fallbackTitle;

      const card = h('div', {
        class: `widget-card widget-card--${cardType}`,
        'data-widget-id': w.id,
        'data-size': size,
        'data-card-type': cardType,
      },
        h('div', { class: 'widget-card-header' },
          h('div', { class: 'widget-title-text', title }, title),
          this._menuEl(w, size, index, widgets.length),
        ),
        h('div', { class: 'widget-body' },
          h('div', { class: 'widget-content widget-loading', id: `widget-content-${w.id}`, 'aria-busy': 'true' }, 'Loading…'),
        ),
        h('div', { class: 'widget-footer' },
          h('div', { class: 'widget-stat', id: `widget-stat-${w.id}` }),
          h('div', { class: 'widget-meta', id: `widget-meta-${w.id}` }),
        ),
      );

      // Column span: explicit user resize wins, then size mapping. Skipped in
      // density mode where the grid lays every card into uniform columns.
      if (!density) {
        const cols = _clamp(layout.cols || SIZE_TO_COLS[size], MIN_COLS, MAX_COLS);
        card.style.gridColumn = `span ${cols}`;
        if (!this.props.readOnly) card.appendChild(this._resizeHandleEl(w, card));
      }

      grid.appendChild(card);
    });

    return grid;
  }

  // Remove a single widget card from the DOM (optimistic delete — no full re-render).
  removeWidget(widgetId) {
    this._destroyChart(widgetId);
    this._root?.querySelector(`.widget-card[data-widget-id="${widgetId}"]`)?.remove();
    if (!this._root?.querySelector('.widget-card')) {
      // Last widget removed — show empty state.
      this.props.widgets$.set([]);
    }
  }

  refreshWidget(widgetId) {
    const widget = this.props.widgets$.get().find(w => w.id === widgetId);
    if (!widget) return;
    this._destroyChart(widgetId);
    const content = this._root?.querySelector(`#widget-content-${widgetId}`);
    const meta = this._root?.querySelector(`#widget-meta-${widgetId}`);
    const stat = this._root?.querySelector(`#widget-stat-${widgetId}`);
    if (content) {
      content.className = 'widget-content widget-loading';
      content.textContent = 'Loading…';
      content.setAttribute('aria-busy', 'true');
    }
    if (meta) meta.textContent = '';
    if (stat) stat.replaceChildren();
    this.props.onLoadData(widget, this._charts);
  }

  _postRender() {
    const widgets = this.props.widgets$.get();
    if (!widgets.length) return;
    widgets.forEach(w => this.props.onLoadData(w, this._charts));
    if (this.props.readOnly) return;
    this._sortable = Sortable.create(this._root, {
      animation:  150,
      ghostClass: 'widget-card--ghost',
      chosenClass: 'widget-card--dragging',
      handle:     '.widget-card-header',
      filter:     '.widget-menu, .widget-menu *, .widget-resize-handle',
      preventOnFilter: false,
      onEnd: ({ item, newIndex }) => this.props.onReorder(item.dataset.widgetId, newIndex),
    });
  }

  _destroyChart(widgetId) {
    const ref = this._charts.get(widgetId);
    if (!ref) return;
    ref._renderToken = (ref._renderToken || 0) + 1;
    Charts.unregisterWidgetChart(ref);
    ref.instance?.destroy();
    this._charts.delete(widgetId);
  }

  _destroyCharts() {
    for (const widgetId of [...this._charts.keys()]) this._destroyChart(widgetId);
  }
}
