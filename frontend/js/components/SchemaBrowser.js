import { Component } from '../framework/component.js';
import { ConnectionService } from '../services/connection.service.js';
import { h } from '../core/dom.js';

function tableLabel(table) {
  return table.schema && table.schema !== 'public' && table.schema !== 'main'
    ? `${table.schema}.${table.name}`
    : table.name;
}

export class SchemaBrowser extends Component {
  constructor(props) {
    super(props);
    this._columns = new Map();
  }

  render() {
    const { connection, tables } = this.props;
    const root = h('div', { class: 'schema-browser' },
      h('div', { class: 'conn-tables-header' }, `Tables (${tables.length})`),
      h('div', { class: 'conn-tables-hint' }, 'Browse columns or open a table to preview data and query suggestions.'),
    );
    const list = h('ul', { class: 'conn-tables-menu', 'aria-label': 'Database tables' });

    tables.forEach((table, index) => {
      const label = tableLabel(table);
      const panelId = `schema-columns-${connection.id}-${index}`;
      const panel = h('div', {
        class: 'conn-column-panel hidden',
        id: panelId,
        role: 'region',
        'aria-label': `Columns in ${label}`,
        'aria-live': 'polite',
      });
      const columnsButton = h('button', {
        type: 'button',
        class: 'btn btn-sm btn-secondary conn-columns-toggle',
        'aria-expanded': 'false',
        'aria-controls': panelId,
        onClick: event => this._toggleColumns(connection, table, panel, event.currentTarget),
      }, 'Show columns');

      list.appendChild(h('li', { class: 'conn-tables-menu-item conn-schema-item' },
        h('div', { class: 'conn-schema-row' },
          h('button', {
            type: 'button',
            class: 'conn-table-btn',
            'aria-label': `Open ${label} in query editor`,
            onClick: () => this.props.onOpenTable?.(table),
          },
            h('span', { class: 'conn-table-name' }, label),
            h('span', { class: 'conn-table-type' }, table.type || 'table'),
          ),
          columnsButton,
        ),
        panel,
      ));
    });

    root.appendChild(list);
    return root;
  }

  async _toggleColumns(connection, table, panel, button) {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!expanded));
    button.textContent = expanded ? 'Show columns' : 'Hide columns';
    panel.classList.toggle('hidden', expanded);
    if (expanded) return;

    const key = `${table.schema || ''}:${table.name}`;
    if (this._columns.has(key)) {
      this._renderColumns(panel, this._columns.get(key));
      return;
    }
    if (panel.dataset.loading === 'true') return;

    panel.dataset.loading = 'true';
    panel.replaceChildren(h('div', { class: 'conn-tables-empty' }, 'Loading columns...'));
    try {
      const result = await ConnectionService.columns(connection.id, {
        schema: table.schema,
        table: table.name,
      });
      const columns = result.columns || [];
      this._columns.set(key, columns);
      this._renderColumns(panel, columns);
    } catch (error) {
      panel.replaceChildren(h('div', { class: 'conn-tables-empty conn-tables-error' }, error.message));
    } finally {
      delete panel.dataset.loading;
    }
  }

  _renderColumns(panel, columns) {
    panel.removeAttribute('data-loading');
    if (!columns.length) {
      panel.replaceChildren(h('div', { class: 'conn-tables-empty' }, 'No columns found.'));
      return;
    }
    panel.replaceChildren(h('ul', { class: 'conn-columns-list', 'aria-label': 'Table columns' },
      columns.map(column => h('li', { class: 'conn-column-item' },
        h('code', { class: 'conn-column-name' }, column.name),
        h('span', { class: 'conn-column-type' }, column.data_type || column.normalized_type || 'unknown'),
        column.is_primary_key ? h('span', { class: 'conn-column-key' }, 'Primary key') : null,
        typeof column.nullable === 'boolean'
          ? h('span', { class: 'conn-column-nullable' }, column.nullable ? 'Nullable' : 'Not null')
          : null,
      )),
    ));
  }
}
