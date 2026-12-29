// ===== ScheduleList component =====
// props: { items$, onTrigger, onEdit, onToggle, onDelete }
//   items$ — signal<null | Schedule[]>
import { Component } from '../framework/component.js';
import { loadingEl, emptyStateEl } from '../ui/states.js';
import { h } from '../core/dom.js';
import { describeCron, formatCronDateTime, nextCronRun } from '../core/cron.js';

export class ScheduleList extends Component {
  onMount() {
    this.watch(this.props.items$);
  }

  render() {
    const items = this.props.items$.get();
    const ul = h('ul', { class: 'list', role: 'list' });

    if (items === null) { ul.appendChild(loadingEl()); return ul; }
    if (!items.length)  { ul.appendChild(emptyStateEl('schedule', 'No scheduled reports yet.')); return ul; }

    items.forEach(s => {
      const recipients = Array.isArray(s.recipients) ? s.recipients : [];
      const description = describeCron(s.cron_expression);
      const scheduleText = description
        ? `${description} · ${s.cron_expression}`
        : s.cron_expression;
      const next = s.is_active ? nextCronRun(s.cron_expression) : null;
      const nextText = !s.is_active
        ? 'Paused — no scheduled delivery'
        : next
          ? `Next run ${formatCronDateTime(next)}`
          : 'No run scheduled within two years';
      const actions = [
        h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => this.props.onTrigger(s.id) }, 'Run Now'),
      ];
      if (typeof this.props.onEdit === 'function') {
        actions.push(h('button', {
          type: 'button', class: 'btn btn-sm btn-secondary',
          'aria-label': `Edit ${s.name}`,
          onClick: () => this.props.onEdit(s),
        }, 'Edit'));
      }
      if (typeof this.props.onToggle === 'function') {
        actions.push(h('button', {
          type: 'button', class: 'btn btn-sm btn-secondary',
          'aria-label': `${s.is_active ? 'Pause' : 'Resume'} ${s.name}`,
          onClick: () => this.props.onToggle(s),
        }, s.is_active ? 'Pause' : 'Resume'));
      }
      actions.push(h('button', {
        type: 'button', class: 'btn btn-sm btn-danger',
        'aria-label': `Delete ${s.name}`,
        onClick: () => this.props.onDelete(s.id),
      }, 'Delete'));

      ul.appendChild(
        h('li', { class: 'list-item list-item-stack', role: 'listitem' },
          h('div', { class: 'list-item-main' },
            h('div', { class: 'list-item-title' },
              h('span', { class: 'sched-name' }, s.name),
              h('span', { class: `badge badge--inline ${s.is_active ? 'badge-success' : 'badge-danger'}` },
                s.is_active ? 'Active' : 'Paused',
              ),
            ),
            h('div', { class: 'list-item-sub' },
              `Dashboard: ${s.dashboard_name || ''} · ${scheduleText}`),
            h('div', { class: 'list-item-sub sched-meta' },
              `${nextText} · Recipients: ${recipients.join(', ')}`),
          ),
          h('div', { class: 'list-item-actions' }, actions),
        ),
      );
    });

    return ul;
  }
}
