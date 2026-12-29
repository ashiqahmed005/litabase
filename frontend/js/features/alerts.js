import { Router } from '../core/router.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { QueryService } from '../services/query.service.js';
import { AlertService } from '../services/alert.service.js';
import { Store } from '../core/store.js';
import { h } from '../core/dom.js';
import { loadingEl, emptyStateEl } from '../ui/states.js';
import { describeCron, cronHint } from '../core/cron.js';

let alerts = null;

function _cronText(expression) {
  const description = describeCron(expression);
  return description ? `${description} (${expression})` : expression;
}

async function _loadPage() {
  const root = document.getElementById('alerts-list');
  root.replaceChildren(loadingEl());
  try {
    alerts = await AlertService.list();
    _render();
  } catch (error) {
    alerts = null;
    root.replaceChildren(h('p', { class: 'empty-state', role: 'status' }, error.message));
  }
}

function _render() {
  const root = document.getElementById('alerts-list');
  root.replaceChildren();
  if (!alerts?.length) {
    root.appendChild(emptyStateEl('alert', 'No threshold alerts yet.'));
    return;
  }

  alerts.forEach(alert => {
    const active = Boolean(alert.is_active);
    const operatorLabel = {
      gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', ne: '≠',
    }[alert.operator] || alert.operator;
    const lastRun = alert.last_evaluated_at
      ? `Last checked ${new Date(alert.last_evaluated_at).toLocaleString()}` : 'Not checked yet';
    root.appendChild(h('div', { class: 'list-item', role: 'listitem' },
      h('div', { class: 'list-item-main' },
        h('div', { class: 'list-item-title' },
          alert.name,
          h('span', { class: `badge badge--inline ${active ? 'badge-success' : 'badge-danger'}` }, active ? 'Active' : 'Paused'),
        ),
        h('div', { class: 'list-item-sub' },
          `${alert.query_name} · ${alert.column_name} ${operatorLabel} ${alert.threshold}`,
        ),
        h('div', { class: 'list-item-sub' },
          `Checks: ${_cronText(alert.cron_expression)} · ${lastRun}`,
        ),
      ),
      h('div', { class: 'list-item-actions' },
        h('button', {
          type: 'button', class: 'btn btn-sm btn-secondary',
          'aria-label': `${active ? 'Pause' : 'Resume'} ${alert.name}`,
          onClick: () => _toggle(alert),
        }, active ? 'Pause' : 'Resume'),
        h('button', {
          type: 'button', class: 'btn btn-sm btn-danger',
          'aria-label': `Delete ${alert.name}`,
          onClick: () => _delete(alert),
        }, 'Delete'),
      ),
    ));
  });
}

function _field(label, input, hint) {
  return h('div', { class: 'form-group' }, label, input, hint);
}

async function _openNewModal() {
  let queries;
  try { queries = await QueryService.list(); }
  catch (error) { Toast.error(error.message); return; }
  const user = Store.getUser();
  if (user?.role !== 'admin') queries = queries.filter(query => query.created_by === user?.id);
  if (!queries.length) { Toast.error('Save a query before creating an alert'); return; }

  const querySelect = h('select', { class: 'select', id: 'alert-query', required: 'required' },
    h('option', { value: '', disabled: 'disabled', selected: 'selected' }, 'Select a saved query'),
    queries.map(query => h('option', { value: query.id }, query.name)),
  );
  const operatorSelect = h('select', { class: 'select', id: 'alert-operator' },
    [['gt', 'Greater than'], ['gte', 'At least'], ['lt', 'Less than'], ['lte', 'At most'], ['eq', 'Equal to'], ['ne', 'Not equal to']]
      .map(([value, label]) => h('option', { value }, label)),
  );
  Modal.open('New Threshold Alert', h('div', { class: 'form' },
    _field(h('label', { for: 'alert-name' }, 'Alert name'),
      h('input', { class: 'form-input', id: 'alert-name', maxlength: '120', required: 'required' })),
    _field(h('label', { for: 'alert-query' }, 'Saved query'), querySelect),
    _field(h('label', { for: 'alert-column' }, 'Numeric result column'),
      h('input', { class: 'form-input', id: 'alert-column', maxlength: '200', required: 'required', placeholder: 'revenue' }),
      h('span', { class: 'form-hint' }, 'The query must return this column as numeric values.')),
    _field(h('label', { for: 'alert-operator' }, 'Condition'), operatorSelect),
    _field(h('label', { for: 'alert-threshold' }, 'Threshold'),
      h('input', { class: 'form-input', id: 'alert-threshold', type: 'number', step: 'any', required: 'required' })),
    _field(h('label', { for: 'alert-cron' }, 'Check schedule (cron)'),
      h('input', { class: 'form-input', id: 'alert-cron', value: '0 * * * *', required: 'required' }),
      h('span', { class: 'form-hint', id: 'alert-cron-hint', role: 'status' },
        'Five fields: minute hour day month weekday. Uses the server timezone.'),
      h('span', { class: 'form-hint' }, 'Email goes to your account when the condition first becomes true.')),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'create-alert-btn' }, 'Create Alert'),
    ),
  ));
  const cronInput = document.getElementById('alert-cron');
  const cronHintEl = document.getElementById('alert-cron-hint');
  const updateCronHint = () => {
    const hint = cronHint(cronInput.value);
    cronHintEl.textContent = !hint.valid
      ? 'Invalid cron expression. Use five fields: minute hour day month weekday.'
      : `${hint.description || cronInput.value.trim()} · Runs in the server timezone.`;
  };
  cronInput.addEventListener('input', updateCronHint);
  updateCronHint();
  document.getElementById('create-alert-btn').addEventListener('click', _create);
}

async function _create() {
  const rawThreshold = document.getElementById('alert-threshold').value.trim();
  if (!rawThreshold) return Toast.error('Enter a finite numeric threshold');
  const threshold = Number(rawThreshold);
  if (!Number.isFinite(threshold)) return Toast.error('Enter a finite numeric threshold');
  const columnName = document.getElementById('alert-column').value.trim();
  if (!columnName) return Toast.error('Enter the numeric result column to watch');
  const name = document.getElementById('alert-name').value.trim();
  if (!name) return Toast.error('Enter a name for this alert');
  const queryId = document.getElementById('alert-query').value;
  if (!queryId) return Toast.error('Select a saved query');
  try {
    await AlertService.create({
      name,
      query_id: queryId,
      column_name: columnName,
      operator: document.getElementById('alert-operator').value,
      threshold,
      cron_expression: document.getElementById('alert-cron').value.trim(),
    });
    Modal.close();
    Toast.success('Threshold alert created');
    await _loadPage();
  } catch (error) { Toast.error(error.message); }
}

async function _toggle(alert) {
  try {
    await AlertService.update(alert.id, { is_active: !alert.is_active });
    await _loadPage();
  } catch (error) { Toast.error(error.message); }
}

function _delete(alert) {
  Modal.confirm({
    title: 'Delete Alert',
    message: `Delete “${alert.name}”?`,
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await AlertService.delete(alert.id);
        Toast.success('Alert deleted');
        await _loadPage();
      } catch (error) { Toast.error(error.message); }
    },
  });
}

export const AlertsFeature = {
  init() {
    Router.onEnter('alerts', _loadPage);
    document.getElementById('new-alert-btn').addEventListener('click', _openNewModal);
  },
};
