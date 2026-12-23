import { Component } from '../framework/component.js';
import { h } from '../core/dom.js';
import { TablePreview } from './TablePreview.js';

function tableLabel(table) {
  return table.schema && table.schema !== 'public' && table.schema !== 'main'
    ? `${table.schema}.${table.name}`
    : table.name;
}

export class SchemaBrowser extends Component {
  constructor(props) {
    super(props);
    this._preview = null;
    this._activeButton = null;
  }

  render() {
    const { connection, tables } = this.props;
    const root = h('div', { class: 'schema-browser' },
      h('div', { class: 'conn-tables-header' }, `Tables (${tables.length})`),
      h('div', { class: 'conn-tables-hint' },
        'Select a table to preview its columns and first 100 rows, or open it in the SQL editor.'),
    );
    this._previewHost = h('div', { class: 'schema-preview-host' });
    const list = h('ul', { class: 'conn-tables-menu', 'aria-label': 'Database tables' });

    tables.forEach(table => {
      const label = tableLabel(table);
      list.appendChild(h('li', { class: 'conn-tables-menu-item' },
        h('button', {
          type: 'button',
          class: 'conn-table-btn',
          'aria-label': `Preview ${label}`,
          onClick: event => this._openPreview(connection, table, event.currentTarget),
        },
          h('span', { class: 'conn-table-name' }, label),
          h('span', { class: 'conn-table-type' }, table.type || 'table'),
        ),
      ));
    });

    root.append(this._previewHost, list);
    return root;
  }

  onDestroy() {
    this._preview?.destroy();
    this._preview = null;
  }

  _openPreview(connection, table, button) {
    this._activeButton?.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'true');
    this._activeButton = button;
    this._preview?.destroy();
    this._preview = new TablePreview({
      connection,
      table,
      isAdmin: Boolean(this.props.isAdmin),
      onOpenInEditor: () => this.props.onOpenTable?.(table),
      onHidden: () => this.props.onVisibilityChanged?.(connection.id),
    }).mount(this._previewHost);
  }
}
