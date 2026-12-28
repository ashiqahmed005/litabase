// ===== DashboardGrid component =====
// props: { items$, loadError$, onOpen, onRetry, emptyMessage, unavailable, scopeLabel, canCreate, onCreate }
//   items$ — signal<null | Dashboard[]>
import { Component } from '../framework/component.js';
import { loadingEl } from '../ui/states.js';
import { icon } from '../ui/icons.js';
import { Utils } from '../core/utils.js';
import { h } from '../core/dom.js';

function _errorEl(message, onRetry) {
  const wrap = h('div', { class: 'empty-state', role: 'alert' },
    h('p', { class: 'error-text' }, message),
  );
  if (onRetry) {
    const button = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Retry');
    button.addEventListener('click', onRetry);
    wrap.appendChild(button);
  }
  return wrap;
}

function _emptyEl(message, { unavailable, canCreate, onCreate }) {
  const wrap = h('div', { class: 'empty-state dashboard-empty', role: 'status', 'aria-live': 'polite' },
    h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, icon('dashboard', { size: 32 })),
    h('p', { class: 'empty-state-title' }, message),
    h('p', { class: 'empty-state-copy' },
      unavailable
        ? 'Choose another project or switch to existing dashboards in the project selector.'
        : 'Connect a table or run a query, save it as a dashboard, and it will appear here with the rest of your work.'),
  );
  if (canCreate && !unavailable && onCreate) {
    const button = h('button', { type: 'button', class: 'btn btn-primary' },
      h('span', { 'aria-hidden': 'true' }, '+'), ' Create dashboard');
    button.addEventListener('click', onCreate);
    wrap.appendChild(button);
  }
  return wrap;
}

function _sortItems(items, sort) {
  const copy = [...items];
  if (sort === 'name') {
    return copy.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }));
  }
  return copy.sort((a, b) => {
    const left = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const right = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    return right - left;
  });
}

export class DashboardGrid extends Component {
  constructor(props = {}) {
    super(props);
    this._query = '';
    this._sort = 'recent';
  }

  onMount() {
    this.watch(this.props.items$);
    if (this.props.loadError$) this.watch(this.props.loadError$);
  }

  _header(count) {
    const scope = this.props.scopeLabel ? ` · ${this.props.scopeLabel}` : '';
    return h('div', { class: 'dashboard-home-header' },
      h('div', { class: 'dashboard-home-heading' },
        h('h1', { class: 'dashboard-home-title' }, 'Dashboards'),
        h('p', { class: 'dashboard-home-subtitle' },
          `${count} dashboard${count === 1 ? '' : 's'}${scope}`),
      ),
    );
  }

  _row(d) {
    const widgetLabel = `${d.widget_count} widget${d.widget_count !== 1 ? 's' : ''}`;
    const descriptionId = `dashboard-${d.id}-description`;
    const metadataId = `dashboard-${d.id}-metadata`;
    return h('div', { class: 'dashboard-card', role: 'listitem' },
      h('button', { type: 'button', class: 'dashboard-card-button',
        'data-dashboard-id': d.id,
        'aria-label': `Open dashboard ${d.name}`,
        'aria-describedby': `${descriptionId} ${metadataId}`,
        onClick: () => this.props.onOpen(d.id) },
        h('span', { class: 'dashboard-card-icon', 'aria-hidden': 'true' }, icon('dashboard', { size: 18 })),
        h('span', { class: 'dashboard-card-main' },
          h('span', { class: 'card-title' }, d.name),
          h('span', { class: 'card-meta', id: descriptionId }, d.description || 'No description'),
        ),
        h('span', { class: 'dashboard-card-meta', id: metadataId },
          h('span', { class: 'badge badge-neutral card-widget-count' }, widgetLabel),
          d.updated_at
            ? h('span', { class: 'card-date' }, `Updated ${Utils.formatDate(d.updated_at)}`)
            : null,
        ),
        h('span', { class: 'dashboard-card-chevron', 'aria-hidden': 'true' },
          icon('chevron', { size: 16 }),
        ),
      ),
    );
  }

  render() {
    const items = this.props.items$.get();
    const error = this.props.loadError$?.get();

    if (error) return _errorEl(error, this.props.onRetry);
    if (items === null) return loadingEl();
    if (!items.length) {
      return h('div', { class: 'dashboard-home' },
        this._header(0),
        _emptyEl(this.props.emptyMessage || 'No dashboards yet. Create your first!', this.props),
      );
    }

    const list = h('div', { class: 'dashboard-list', role: 'list' });
    const noMatches = h('p', { class: 'dashboard-list-empty hidden', role: 'status', 'aria-live': 'polite' });
    const scope = this.props.scopeLabel ? ` · ${this.props.scopeLabel}` : '';

    const paint = () => {
      const query = this._query.trim().toLowerCase();
      const visible = _sortItems(items, this._sort).filter(d => {
        if (!query) return true;
        return `${d.name || ''} ${d.description || ''}`.toLowerCase().includes(query);
      });
      list.replaceChildren(...visible.map(d => this._row(d)));
      list.classList.toggle('hidden', visible.length === 0);
      noMatches.classList.toggle('hidden', visible.length > 0);
      noMatches.textContent = visible.length === 0
        ? `No dashboards match “${this._query.trim()}”.`
        : '';
    };

    const search = h('input', {
      type: 'search',
      id: 'dashboard-list-search',
      class: 'search-input dashboard-list-search',
      placeholder: 'Search dashboards…',
      'aria-label': 'Search dashboards',
    });
    search.addEventListener('input', event => {
      this._query = event.target.value;
      paint();
    });
    search.addEventListener('keydown', event => {
      if (event.key === 'Escape' && search.value) {
        event.preventDefault();
        search.value = '';
        this._query = '';
        paint();
      }
    });

    const sort = h('select', {
      id: 'dashboard-list-sort',
      class: 'select select-sm dashboard-list-sort',
      'aria-label': 'Sort dashboards',
    },
      h('option', { value: 'recent' }, 'Recently updated'),
      h('option', { value: 'name' }, 'Name (A–Z)'),
    );
    sort.addEventListener('change', event => {
      this._sort = event.target.value;
      paint();
    });

    const header = h('div', { class: 'dashboard-home-header' },
      h('div', { class: 'dashboard-home-heading' },
        h('h1', { class: 'dashboard-home-title' }, 'Dashboards'),
        h('p', { class: 'dashboard-home-subtitle' },
          `${items.length} dashboard${items.length === 1 ? '' : 's'}${scope}`),
      ),
      h('div', { class: 'dashboard-list-toolbar' },
        h('label', { for: 'dashboard-list-search', class: 'sr-only' }, 'Search dashboards'),
        search,
        h('label', { for: 'dashboard-list-sort', class: 'sr-only' }, 'Sort dashboards'),
        sort,
      ),
    );

    paint();
    return h('div', { class: 'dashboard-home' }, header, list, noMatches);
  }
}
