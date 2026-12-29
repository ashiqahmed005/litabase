import { Component } from '../framework/component.js';
import { loadingEl, emptyStateEl } from '../ui/states.js';
import { Utils } from '../core/utils.js';
import { h } from '../core/dom.js';

export class ModelList extends Component {
  onMount() {
    this.watch(this.props.items$);
  }

  render() {
    const items = this.props.items$.get();
    const loadError = this.props.loadError$?.get();
    const ul = h('ul', { class: 'list', role: 'list' });

    if (items === null && !loadError) { ul.appendChild(loadingEl()); return ul; }
    if (loadError) {
      ul.appendChild(h('li', { class: 'list-item model-list-error' },
        h('p', { role: 'alert' }, loadError),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary',
          onClick: () => this.props.onRetry?.(),
        }, 'Retry'),
      ));
    }
    if (!items?.length) {
      if (!loadError) {
        const term = String((typeof this.props.getSearchTerm === 'function'
          ? this.props.getSearchTerm() : this.props.searchTerm) || '').trim();
        ul.appendChild(emptyStateEl('model', term
          ? `No data models match “${term}”. Try a different search or clear it to see all models.`
          : 'No data models yet. Save one from the SQL editor.'));
      }
      return ul;
    }

    items.forEach(model => {
      const fieldCount = Array.isArray(model.fields) ? model.fields.length : 0;
      const details = [
        model.description,
        model.connection_name,
        `${fieldCount} field${fieldCount === 1 ? '' : 's'}`,
        Utils.formatDate(model.updated_at),
      ].filter(Boolean).join(' · ');
      const canManage = this.props.isAdmin ||
        (this.props.currentUserId != null && model.created_by === this.props.currentUserId);

      ul.appendChild(
        h('li', { class: 'list-item', role: 'listitem' },
          h('div', { class: 'list-item-main' },
            h('div', { class: 'list-item-title' }, model.name),
            h('div', { class: 'list-item-sub' }, details),
          ),
          h('div', { class: 'list-item-actions' },
            h('button', {
              type: 'button',
              class: 'btn btn-sm btn-secondary',
              'aria-label': `Open ${model.name} in Editor`,
              onClick: () => this.props.onOpen(model.id),
            }, 'Open in editor'),
            canManage ? h('button', {
              type: 'button',
              class: 'btn btn-sm btn-danger',
              'aria-label': `Delete ${model.name}`,
              onClick: () => this.props.onDelete(model.id),
            }, 'Delete') : null,
          ),
        ),
      );
    });

    return ul;
  }
}
