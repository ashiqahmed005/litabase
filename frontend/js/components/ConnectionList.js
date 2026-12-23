// ===== ConnectionList component =====
// props: { items$, onTest, onDelete }
//   items$ — signal<null | Connection[]>  (null = loading)
import { Component } from '../framework/component.js';
import { loadingEl, emptyStateEl } from '../ui/states.js';
import { h } from '../core/dom.js';

export class ConnectionList extends Component {
  onMount() {
    this.watch(this.props.items$);
  }

  render() {
    const items = this.props.items$.get();
    const ul = h('ul', { class: 'list', role: 'list' });

    if (items === null) { ul.appendChild(loadingEl()); return ul; }
    if (!items.length)  { ul.appendChild(emptyStateEl('⊕', 'No connections yet.')); return ul; }

    items.forEach(conn => {
      const tablesPanel = h('div', { class: 'conn-tables hidden', id: `conn-tables-${conn.id}` });
      ul.appendChild(
        h('li', { class: 'list-item list-item-stack', role: 'listitem' },
          h('div', { class: 'list-item-row' },
            h('div', { class: 'list-item-main' },
              h('div', { class: 'list-item-title' }, conn.name),
              h('div', { class: 'list-item-sub' }, `${conn.type} · ${conn.host || conn.database_name || ''}`),
            ),
            h('div', { class: 'list-item-actions' },
              h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => this.props.onShowTables(conn.id) }, 'Tables'),
              h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => this.props.onTest(conn.id) }, 'Test'),
              this.props.onManageHidden ? h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => this.props.onManageHidden(conn.id) }, 'Hidden data') : null,
              this.props.onDelete ? h('button', { type: 'button', class: 'btn btn-sm btn-danger',    onClick: () => this.props.onDelete(conn.id) }, 'Delete') : null,
            ),
          ),
          tablesPanel,
        ),
      );
    });

    return ul;
  }
}
