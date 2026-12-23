import { Component } from '../framework/component.js';
import { ConnectionService } from '../services/connection.service.js';
import { h } from '../core/dom.js';
import { TablePreview } from './TablePreview.js';

let _browserSeq = 0;

function tableLabel(table) {
  return table.schema ? `${table.schema}.${table.name}` : table.name;
}

function tableKey(table) {
  return JSON.stringify([table.schema ?? null, table.name]);
}

function isAccessLoss(error) {
  return error?.status === 403 || error?.status === 404;
}

export class SchemaBrowser extends Component {
  constructor(props) {
    super(props);
    this._uid = `table-browser-${++_browserSeq}`;
    this._tables = [];
    this._search = '';
    this._nextOffset = null;
    this._hasMore = false;
    this._listGeneration = 0;
    this._loading = false;
    this._loadingMore = false;
    this._listError = null;
    this._selectedTable = null;
    this._selectedKey = null;
    this._preview = null;
    this._activeButton = null;
    this._searchTimer = null;
    this._destroyed = false;
    this._shouldRefocusMore = false;
    this._pageSize = 25;
  }

  render() {
    const searchId = `${this._uid}-search`;
    this._searchInput = h('input', {
      id: searchId,
      type: 'search',
      class: 'search-input table-browser-search',
      placeholder: 'Search tables by schema or name…',
      autocomplete: 'off',
      onInput: event => this._onSearchInput(event.target.value),
      onKeydown: event => this._onSearchKeydown(event),
    });
    this._status = h('p', {
      class: 'table-browser-status',
      role: 'status',
      'aria-live': 'polite',
    });
    this._listHost = h('div', { class: 'table-browser-list-host' });
    this._moreHost = h('div', { class: 'table-browser-more' });
    this._previewHost = h('div', { class: 'schema-preview-host table-browser-preview-host' });

    const root = h('div', {
      class: 'table-browser',
      'data-connection-id': this.props.connection.id,
    },
      h('section', {
        class: 'table-browser-catalog',
        'aria-labelledby': `${this._uid}-heading`,
      },
        h('div', { class: 'table-browser-catalog-header' },
          h('h2', { id: `${this._uid}-heading`, class: 'table-browser-heading' }, 'Tables'),
          h('p', { class: 'table-browser-hint' },
            'Search and select a table to inspect its columns and first 100 rows.'),
        ),
        h('label', { class: 'table-browser-search-label', for: searchId }, 'Search tables'),
        this._searchInput,
        this._status,
        this._listHost,
        this._moreHost,
      ),
      h('section', { class: 'table-browser-detail', 'aria-label': 'Selected table' }, this._previewHost),
    );
    this._renderPlaceholder();
    return root;
  }

  onMount() {
    this._loadPage({ reset: true });
  }

  onDestroy() {
    this._destroyed = true;
    this._listGeneration++;
    clearTimeout(this._searchTimer);
    this._searchTimer = null;
    this._preview?.destroy();
    this._preview = null;
    this._activeButton = null;
  }

  focusSearch() {
    this._searchInput?.focus();
  }

  applyVisibilityChange(detail, { focus = false } = {}) {
    if (this._destroyed) return;
    const selected = this._selectedTable;
    const sameTable = selected && detail?.schema === selected.schema && detail?.table === selected.name;

    if (detail?.kind === 'table') {
      if (sameTable) {
        this._clearSelection();
        this._renderPlaceholder();
        if (focus) this._searchInput?.focus();
      }
      this._loadPage({ reset: true });
      return;
    }

    if (detail?.kind === 'column') {
      if (sameTable) this._preview?.reload();
      return;
    }

    if (this._preview) this._preview.reload();
    this._loadPage({ reset: true });
  }

  _onSearchInput(value) {
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => {
      this._applySearch(value);
    }, 220);
  }

  _onSearchKeydown(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      this._applySearch(event.target.value);
      return;
    }
    if (event.key === 'Escape' && event.target.value) {
      event.preventDefault();
      event.target.value = '';
      this._applySearch('');
    }
  }

  _applySearch(value) {
    clearTimeout(this._searchTimer);
    this._searchTimer = null;
    const search = String(value || '').trim();
    if (search === this._search && !this._loading && !this._listError) return;
    this._search = search;
    this._loadPage({ reset: true });
  }

  async _loadPage({ reset = false } = {}) {
    if (this._destroyed) return;
    if (!reset && (this._loading || this._loadingMore || !this._hasMore || this._nextOffset == null)) return;

    const generation = reset ? ++this._listGeneration : this._listGeneration;
    const offset = reset ? 0 : this._nextOffset;
    if (reset) {
      clearTimeout(this._searchTimer);
      this._tables = [];
      this._nextOffset = null;
      this._hasMore = false;
      this._listError = null;
      this._loading = true;
      this._loadingMore = false;
      this._renderList();
      this._renderMore();
      this._renderStatus();
    } else {
      this._loadingMore = true;
      this._listError = null;
      this._renderMore();
      this._renderStatus();
    }

    try {
      const response = await ConnectionService.tables(this.props.connection.id, {
        search: this._search || undefined,
        limit: this._pageSize,
        offset,
      });
      if (this._destroyed || generation !== this._listGeneration) return;
      const tables = Array.isArray(response?.tables) ? response.tables : [];
      const previousCount = this._tables.length;
      this._tables = reset ? tables : [...this._tables, ...tables];
      this._nextOffset = Number.isInteger(response?.nextOffset) ? response.nextOffset : null;
      this._hasMore = Boolean(response?.hasMore) && this._nextOffset !== null;
      this._loading = false;
      this._loadingMore = false;
      this._listError = null;
      this._renderList();
      this._renderMore();
      this._renderStatus();
      if (!reset && this._shouldRefocusMore) {
        this._shouldRefocusMore = false;
        const buttons = [...this._listHost.querySelectorAll('.table-browser-table-btn')];
        const target = buttons[previousCount] || buttons[buttons.length - 1];
        (this._moreButton || target || this._searchInput)?.focus();
      }
    } catch (error) {
      if (this._destroyed || generation !== this._listGeneration) return;
      this._loading = false;
      this._loadingMore = false;
      if (this._handleAccessLoss(error)) {
        this._listHost?.replaceChildren();
        this._moreHost?.replaceChildren();
        if (this._status) this._status.textContent = '';
        return;
      }
      this._listError = error;
      if (reset) {
        this._renderList();
        this._renderMore();
      } else {
        this._renderMore(error);
      }
      this._renderStatus();
    }
  }

  _loadMore() {
    if (this._loadingMore || !this._hasMore || this._nextOffset == null) return;
    this._shouldRefocusMore = document.activeElement === this._moreButton;
    this._loadPage({ reset: false });
  }

  _renderList() {
    if (!this._listHost) return;
    if (this._loading) {
      this._listHost.replaceChildren(h('p', { class: 'table-browser-loading', role: 'status' }, 'Loading tables…'));
      return;
    }
    if (this._listError) {
      this._listHost.replaceChildren(h('div', {
        class: 'conn-tables-empty conn-tables-error table-browser-error',
        role: 'alert',
      },
        h('p', {}, this._listError.message || 'Unable to load tables.'),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary',
          onClick: () => this._loadPage({ reset: true }),
        }, 'Retry'),
      ));
      return;
    }
    if (!this._tables.length) {
      if (this._hasMore) {
        const message = this._search
          ? `No matching tables in the scanned portion for “${this._search}”. Use Load more tables to continue.`
          : 'No visible tables in the scanned portion. Use Load more tables to continue.';
        this._listHost.replaceChildren(h('div', { class: 'table-browser-empty' },
          h('p', {}, message),
        ));
      } else if (this._search) {
        this._listHost.replaceChildren(h('div', { class: 'table-browser-empty' },
          h('p', {}, `No tables match “${this._search}”.`),
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            onClick: () => {
              this._search = '';
              this._searchInput.value = '';
              this._loadPage({ reset: true });
            },
          }, 'Clear search'),
        ));
      } else {
        this._listHost.replaceChildren(h('div', { class: 'table-browser-empty' },
          h('p', {}, 'No visible tables in this source. Check source permissions or hidden data settings.'),
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            onClick: () => this._loadPage({ reset: true }),
          }, 'Retry'),
        ));
      }
      return;
    }

    const list = h('ul', { class: 'table-browser-list', 'aria-label': 'Authorized tables' });
    this._tables.forEach(table => {
      const key = tableKey(table);
      const label = tableLabel(table);
      list.appendChild(h('li', { class: 'table-browser-list-item' },
        h('button', {
          type: 'button',
          class: 'conn-table-btn table-browser-table-btn',
          'aria-label': `Preview ${label}`,
          'aria-current': key === this._selectedKey ? 'true' : null,
          'data-table-key': key,
          onClick: () => this._openPreview(table),
        },
          h('span', { class: 'conn-table-name' }, label),
          h('span', { class: 'conn-table-type' }, table.type || 'table'),
        ),
      ));
    });
    this._listHost.replaceChildren(list);
    this._syncActiveButton();
  }

  _renderMore(error = null) {
    if (!this._moreHost) return;
    this._moreButton = null;
    if (error) {
      this._moreHost.replaceChildren(h('div', {
        class: 'conn-tables-empty conn-tables-error table-browser-more-error',
        role: 'alert',
      },
        h('p', {}, error.message || 'Unable to load more tables.'),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary',
          onClick: () => this._loadMore(),
        }, 'Retry'),
      ));
      return;
    }
    if (this._loadingMore) {
      this._moreButton = h('button', {
        type: 'button',
        class: 'btn btn-sm btn-secondary table-browser-more-btn',
        disabled: '',
      }, 'Loading more…');
      this._moreHost.replaceChildren(this._moreButton);
      return;
    }
    if (!this._loading && this._hasMore) {
      this._moreButton = h('button', {
        type: 'button',
        class: 'btn btn-sm btn-secondary table-browser-more-btn',
        onClick: () => this._loadMore(),
      }, 'Load more tables');
      this._moreHost.replaceChildren(this._moreButton);
      return;
    }
    this._moreHost.replaceChildren();
  }

  _renderStatus() {
    if (!this._status) return;
    if (this._loading) {
      this._status.textContent = 'Loading tables…';
      return;
    }
    if (this._listError && !this._tables.length) {
      this._status.textContent = 'Unable to load tables.';
      return;
    }
    if (!this._tables.length) {
      if (this._hasMore) {
        this._status.textContent = this._search
          ? 'No matching tables so far · more available.'
          : 'No visible tables so far · more available.';
        return;
      }
      this._status.textContent = this._search
        ? `No tables match “${this._search}”.`
        : 'No visible tables in this source.';
      return;
    }
    const noun = this._tables.length === 1 ? 'table' : 'tables';
    const prefix = this._search
      ? `Showing ${this._tables.length} matching ${noun}`
      : `Showing ${this._tables.length} ${noun}`;
    this._status.textContent = this._hasMore ? `${prefix} · more available.` : `${prefix}.`;
  }

  _renderPlaceholder() {
    this._previewHost.replaceChildren(h('div', { class: 'table-browser-placeholder' },
      h('p', {}, 'Select a table from the list to preview its columns and first 100 rows.'),
    ));
  }

  _syncActiveButton() {
    this._activeButton = null;
    if (!this._listHost) return;
    const buttons = [...this._listHost.querySelectorAll('.table-browser-table-btn')];
    buttons.forEach(button => {
      const active = Boolean(this._selectedKey) && button.dataset.tableKey === this._selectedKey;
      if (active) {
        button.setAttribute('aria-current', 'true');
        this._activeButton = button;
      } else {
        button.removeAttribute('aria-current');
      }
    });
  }

  _findTableButton(key) {
    if (!key || !this._listHost) return null;
    return [...this._listHost.querySelectorAll('.table-browser-table-btn')]
      .find(button => button.dataset.tableKey === key) || null;
  }

  _openPreview(table) {
    this._selectedTable = table;
    this._selectedKey = tableKey(table);
    this._syncActiveButton();
    this._preview?.destroy();
    this._previewHost.replaceChildren();
    this._preview = new TablePreview({
      connection: this.props.connection,
      table,
      projectId: this.props.projectId ?? null,
      isAdmin: Boolean(this.props.isAdmin),
      onOpenInEditor: () => this.props.onOpenTable?.(table),
      onCreateDashboard: payload => this.props.onCreateDashboard?.(payload),
      onClose: () => this._closePreview(),
      onHidden: detail => this.props.onVisibilityChanged?.(detail),
      onAccessLost: error => this._handleAccessLoss(error),
    }).mount(this._previewHost);
    this._preview.focus();
  }

  _closePreview() {
    const key = this._selectedKey;
    this._preview?.destroy();
    this._preview = null;
    this._clearSelection();
    this._renderPlaceholder();
    const target = this._findTableButton(key);
    (target || this._searchInput)?.focus();
  }

  _clearSelection() {
    this._selectedTable = null;
    this._selectedKey = null;
    this._activeButton = null;
    this._syncActiveButton();
  }

  _handleAccessLoss(error) {
    if (isAccessLoss(error) && typeof this.props.onAccessLost === 'function') {
      this.props.onAccessLost(error);
      return true;
    }
    return false;
  }
}
