import { Component } from '../framework/component.js';
import { ConnectionService } from '../services/connection.service.js';
import { Toast } from '../ui/toast.js';
import { h } from '../core/dom.js';

let _previewSeq = 0;

function tableLabel(table) {
  return table.schema ? `${table.schema}.${table.name}` : table.name;
}

function isAccessLoss(error) {
  return error?.status === 403 || error?.status === 404;
}

export class TablePreview extends Component {
  constructor(props) {
    super(props);
    this._uid = `table-preview-${++_previewSeq}`;
    this._previewGeneration = 0;
    this._columnsGeneration = 0;
    this._previewLoading = false;
    this._columnsLoading = false;
    this._columnsLoaded = false;
    this._busy = false;
    this._destroyed = false;
  }

  render() {
    const { table, isAdmin } = this.props;
    const label = tableLabel(table);
    this._previewBody = h('div', { class: 'table-preview-body' });
    this._columnsBody = h('div', { class: 'table-preview-body' });
    this._titleEl = h('h3', { class: 'table-preview-title', tabindex: '-1' }, label);

    const previewTab = this._tab('preview', 'Preview');
    const columnsTab = this._tab('columns', 'Columns');
    this._tabButtons = { preview: previewTab, columns: columnsTab };
    this._panels = {
      preview: h('div', {
        class: 'table-preview-panel',
        id: `${this._uid}-panel-preview`,
        role: 'tabpanel',
        'aria-labelledby': `${this._uid}-tab-preview`,
        tabindex: '0',
      },
        h('p', { class: 'table-preview-note' }, 'Preview · limited to 100 rows.'),
        this._previewBody,
      ),
      columns: h('div', {
        class: 'table-preview-panel hidden',
        id: `${this._uid}-panel-columns`,
        role: 'tabpanel',
        'aria-labelledby': `${this._uid}-tab-columns`,
        tabindex: '0',
      }, this._columnsBody),
    };

    const tablist = h('div', {
      class: 'table-preview-tabs',
      role: 'tablist',
      'aria-label': `${label} views`,
      onKeydown: event => this._onTabKeydown(event),
    }, previewTab, columnsTab);

    return h('div', {
      class: 'table-preview',
      role: 'region',
      'aria-label': `Table preview for ${label}`,
    },
      h('div', { class: 'table-preview-header' },
        this._titleEl,
        h('div', { class: 'table-preview-actions' },
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-primary',
            'aria-label': `Create dashboard from ${label}`,
            onClick: () => this._createDashboard(),
          }, 'Create dashboard'),
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            'aria-label': `Open ${label} in SQL editor`,
            onClick: () => this.props.onOpenInEditor?.(),
          }, 'Open in SQL editor'),
          isAdmin ? h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            'aria-label': `Hide ${label} from previews and metadata`,
            onClick: () => this._hideTable(),
          }, 'Hide table') : null,
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            'aria-label': `Close preview for ${label}`,
            onClick: () => this.props.onClose?.(),
          }, 'Close preview'),
        ),
      ),
      tablist,
      this._panels.preview,
      this._panels.columns,
    );
  }

  onMount() {
    this._loadPreview();
  }

  onDestroy() {
    this._destroyed = true;
    this._previewGeneration++;
    this._columnsGeneration++;
  }

  focus() {
    this._titleEl?.focus();
  }

  reload() {
    if (this._destroyed) return;
    this._loadPreview();
    if (this._columnsLoaded || this._columnsLoading) this._loadColumns();
  }

  _tab(name, text) {
    return h('button', {
      type: 'button',
      role: 'tab',
      class: 'table-preview-tab',
      id: `${this._uid}-tab-${name}`,
      'aria-controls': `${this._uid}-panel-${name}`,
      'aria-selected': name === 'preview' ? 'true' : 'false',
      tabindex: name === 'preview' ? '0' : '-1',
      onClick: () => this._selectTab(name),
    }, text);
  }

  _selectTab(name, focus = false) {
    for (const key of ['preview', 'columns']) {
      const selected = key === name;
      this._tabButtons[key].setAttribute('aria-selected', String(selected));
      this._tabButtons[key].setAttribute('tabindex', selected ? '0' : '-1');
      this._panels[key].classList.toggle('hidden', !selected);
    }
    if (focus) this._tabButtons[name]?.focus();
    if (name === 'columns' && !this._columnsLoaded && !this._columnsLoading) this._loadColumns();
  }

  _onTabKeydown(event) {
    const names = ['preview', 'columns'];
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = event.target === this._tabButtons.columns ? 1 : 0;
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? names.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + names.length) % names.length;
    this._selectTab(names[next], true);
  }

  _createDashboard() {
    const { table, connection } = this.props;
    this.props.onCreateDashboard?.({
      projectId: this.props.projectId ?? null,
      connectionId: connection.id,
      schema: table.schema ?? null,
      table: table.name,
    });
  }

  _handleAccessLoss(error) {
    if (!isAccessLoss(error)) return false;
    if (typeof this.props.onAccessLost === 'function') {
      this.props.onAccessLost(error);
      return true;
    }
    return false;
  }

  async _loadPreview() {
    const generation = ++this._previewGeneration;
    this._previewLoading = true;
    this._previewBody.replaceChildren(h('p', { class: 'table-preview-status', role: 'status' }, 'Loading preview…'));
    try {
      const result = await ConnectionService.preview(this.props.connection.id, {
        schema: this.props.table.schema,
        table: this.props.table.name,
      });
      if (this._destroyed || generation !== this._previewGeneration) return;
      this._renderPreview(result);
    } catch (error) {
      if (this._destroyed || generation !== this._previewGeneration) return;
      if (this._handleAccessLoss(error)) {
        this._previewBody.replaceChildren();
        return;
      }
      this._renderError(this._previewBody, error.message || 'Unable to load preview.', () => this._loadPreview());
    } finally {
      if (!this._destroyed && generation === this._previewGeneration) this._previewLoading = false;
    }
  }

  _renderPreview(result) {
    const columns = result.columns || [];
    const rows = result.rows || [];
    const rowCount = Number.isInteger(result.rowCount) ? result.rowCount : rows.length;
    const limit = result.rowLimit || 100;
    const summary = h('p', { class: 'table-preview-summary', role: 'status' },
      `Showing ${rowCount} row${rowCount === 1 ? '' : 's'}${result.truncated ? ' · more rows available' : ''}.`);
    if (!rows.length) {
      this._previewBody.replaceChildren(summary, h('p', { class: 'conn-tables-empty' }, 'No rows returned.'));
      return;
    }
    const table = h('table', { class: 'table-preview-table' },
      h('caption', { class: 'sr-only' },
        `Preview of ${tableLabel(this.props.table)}, limited to ${limit} rows`),
      h('thead', {}, h('tr', {}, columns.map(column => h('th', { scope: 'col' }, column)))),
      h('tbody', {}, rows.map(row => h('tr', {}, columns.map((_, index) => {
        const value = row[index];
        if (value === null || value === undefined) return h('td', { class: 'null-value' }, 'NULL');
        return h('td', {}, typeof value === 'object' ? JSON.stringify(value) : String(value));
      })))),
    );
    this._previewBody.replaceChildren(summary, h('div', { class: 'table-preview-table-wrap' }, table));
  }

  async _loadColumns() {
    const generation = ++this._columnsGeneration;
    this._columnsLoading = true;
    this._columnsBody.replaceChildren(h('p', { class: 'table-preview-status', role: 'status' }, 'Loading columns…'));
    try {
      const result = await ConnectionService.columns(this.props.connection.id, {
        schema: this.props.table.schema,
        table: this.props.table.name,
      });
      if (this._destroyed || generation !== this._columnsGeneration) return;
      this._columnsLoaded = true;
      this._renderColumns(result.columns || []);
    } catch (error) {
      if (this._destroyed || generation !== this._columnsGeneration) return;
      if (this._handleAccessLoss(error)) {
        this._columnsBody.replaceChildren();
        return;
      }
      this._renderError(this._columnsBody, error.message || 'Unable to load columns.', () => this._loadColumns());
    } finally {
      if (!this._destroyed && generation === this._columnsGeneration) this._columnsLoading = false;
    }
  }

  _renderColumns(columns) {
    if (!columns.length) {
      this._columnsBody.replaceChildren(h('p', { class: 'conn-tables-empty' }, 'No visible columns.'));
      return;
    }
    const { table, isAdmin } = this.props;
    const list = h('ul', { class: 'conn-columns-list', 'aria-label': `Columns in ${tableLabel(table)}` },
      columns.map(column => h('li', { class: 'conn-column-item' },
        h('code', { class: 'conn-column-name' }, column.name),
        h('span', { class: 'conn-column-type' }, column.data_type || column.normalized_type || 'unknown'),
        column.is_primary_key ? h('span', { class: 'conn-column-key' }, 'Primary key') : null,
        typeof column.nullable === 'boolean'
          ? h('span', { class: 'conn-column-nullable' }, column.nullable ? 'Nullable' : 'Not null')
          : null,
        isAdmin ? h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary conn-column-hide',
          'aria-label': `Hide column ${column.name}`,
          onClick: () => this._hideColumn(column),
        }, 'Hide') : null,
      )),
    );
    this._columnsBody.replaceChildren(list);
  }

  _renderError(container, message, retry) {
    container.replaceChildren(h('div', { class: 'conn-tables-empty conn-tables-error', role: 'alert' },
      message, ' ',
      h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: retry }, 'Retry'),
    ));
  }

  async _saveHidden(buildNext, detail) {
    if (this._busy) return;
    this._busy = true;
    try {
      const current = await ConnectionService.visibility(this.props.connection.id);
      if (this._destroyed) return;
      const next = buildNext({
        hidden_tables: current?.hidden_tables || [],
        hidden_columns: current?.hidden_columns || [],
      });
      await ConnectionService.updateVisibility(this.props.connection.id, {
        hidden_tables: next.hidden_tables,
        hidden_columns: next.hidden_columns,
        version: current?.version ?? 0,
      });
      if (this._destroyed) return;
      this.props.onHidden?.(detail);
    } catch (error) {
      if (this._destroyed) return;
      if (this._handleAccessLoss(error)) return;
      Toast.error(error.message || 'Unable to update hidden data.');
    } finally {
      this._busy = false;
    }
  }

  _hideTable() {
    const { table } = this.props;
    return this._saveHidden(current => ({
      ...current,
      hidden_tables: [...current.hidden_tables, { schema: table.schema, table: table.name }],
    }), { kind: 'table', schema: table.schema ?? null, table: table.name });
  }

  _hideColumn(column) {
    const { table } = this.props;
    return this._saveHidden(current => ({
      ...current,
      hidden_columns: [...current.hidden_columns, {
        schema: table.schema, table: table.name, column: column.name,
      }],
    }), { kind: 'column', schema: table.schema ?? null, table: table.name, column: column.name });
  }
}
