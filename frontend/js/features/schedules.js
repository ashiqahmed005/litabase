// ===== Schedules Feature =====
import { signal } from '../framework/signal.js';
import { Router } from '../core/router.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { ScheduleList } from '../components/ScheduleList.js';
import { ScheduleService } from '../services/schedule.service.js';
import { DashboardService } from '../services/dashboard.service.js';
import { populateSelect } from '../ui/templates.js';
import { h } from '../core/dom.js';
import { cronHint, formatCronDateTime, CRON_PRESETS } from '../core/cron.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const items$ = signal(null);
let _list    = null;

// ── Cron helpers ──────────────────────────────────────────────────────────────
function _cronHintText(expression) {
  const expr = String(expression || '').trim();
  if (!expr) return 'Five fields: minute hour day month weekday. Runs in the server timezone.';
  const hint = cronHint(expr);
  if (!hint.valid) return 'Invalid cron expression. Use five fields: minute hour day month weekday.';
  const next = hint.nextRun
    ? ` Next run about ${formatCronDateTime(hint.nextRun)} in your local time.`
    : '';
  return `${hint.description || expr}.${next} Delivery follows the server timezone.`;
}

function _bindCronField(inputId, hintId, presetId) {
  const input = document.getElementById(inputId);
  const hint = document.getElementById(hintId);
  if (!input || !hint) return;
  const update = () => { hint.textContent = _cronHintText(input.value); };
  input.addEventListener('input', update);
  update();
  const preset = presetId ? document.getElementById(presetId) : null;
  if (preset) {
    preset.addEventListener('change', () => {
      if (!preset.value) return;
      input.value = preset.value;
      update();
    });
  }
}

function _presetSelect(id) {
  return h('select', { class: 'select', id },
    h('option', { value: '' }, 'Custom expression…'),
    CRON_PRESETS.map(preset => h('option', { value: preset.value }, preset.label)),
  );
}

// ── Form factories ────────────────────────────────────────────────────────────
function _newScheduleFormEl(dashboards) {
  const dashSelect = h('select', { class: 'select', id: 'sched-dashboard' });
  populateSelect(dashSelect, dashboards, d => d.id, d => d.name);

  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-name' }, 'Schedule Name'),
      h('input', { class: 'form-input', id: 'sched-name', placeholder: 'e.g. Weekly Sales Report' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-dashboard' }, 'Dashboard'),
      dashSelect,
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-cron' }, 'Schedule (cron)'),
      _presetSelect('sched-preset'),
      h('input', { class: 'form-input', id: 'sched-cron', value: '0 9 * * 1', placeholder: '0 9 * * 1  (Monday 9am)' }),
      h('span', { class: 'form-hint', id: 'sched-cron-hint', role: 'status' },
        'Five fields: minute hour day month weekday. Runs in the server timezone.'),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-recipients' }, 'Recipients (comma separated)'),
      h('input', { class: 'form-input', id: 'sched-recipients', placeholder: 'alice@example.com, bob@example.com' }),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'create-sched-btn' }, 'Create Schedule'),
    ),
  );
}

function _editScheduleFormEl(schedule) {
  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-name' }, 'Schedule Name'),
      h('input', { class: 'form-input', id: 'sched-name', value: schedule.name || '' }),
    ),
    h('div', { class: 'form-group' },
      h('span', { class: 'form-hint' }, `Dashboard: ${schedule.dashboard_name || 'Unknown'} (cannot be changed)`),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-cron' }, 'Schedule (cron)'),
      _presetSelect('sched-preset'),
      h('input', { class: 'form-input', id: 'sched-cron', value: schedule.cron_expression || '' }),
      h('span', { class: 'form-hint', id: 'sched-cron-hint', role: 'status' }, ''),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'sched-recipients' }, 'Recipients (comma separated)'),
      h('input', { class: 'form-input', id: 'sched-recipients',
        value: (schedule.recipients || []).join(', ') }),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'save-sched-btn' }, 'Save Changes'),
    ),
  );
}

// ── Private handlers ──────────────────────────────────────────────────────────

function _parseRecipients() {
  return document.getElementById('sched-recipients').value
    .split(',').map(e => e.trim()).filter(Boolean);
}

async function _loadPage() {
  items$.set(null);
  try {
    items$.set(await ScheduleService.list());
  } catch(err) { Toast.error(err.message); }
}

async function _openNewModal() {
  let dashboards;
  try { dashboards = await DashboardService.list(); } catch (error) { return Toast.error(error.message); }
  if (!dashboards.length) return Toast.error('Create a dashboard first');
  Modal.open('New Schedule', _newScheduleFormEl(dashboards));
  _bindCronField('sched-cron', 'sched-cron-hint', 'sched-preset');
  document.getElementById('create-sched-btn').addEventListener('click', _handleCreate);
}

function _openEditModal(schedule) {
  Modal.open('Edit Schedule', _editScheduleFormEl(schedule));
  _bindCronField('sched-cron', 'sched-cron-hint', 'sched-preset');
  document.getElementById('save-sched-btn').addEventListener('click', () => _handleEdit(schedule));
}

async function _handleCreate() {
  const recipients = _parseRecipients();
  if (!recipients.length) return Toast.error('Add at least one recipient');
  try {
    await ScheduleService.create({
      name:            document.getElementById('sched-name').value.trim(),
      dashboard_id:    document.getElementById('sched-dashboard').value,
      cron_expression: document.getElementById('sched-cron').value.trim(),
      recipients,
    });
    Modal.close();
    Toast.success('Schedule created!');
    _loadPage();
  } catch(err) { Toast.error(err.message); }
}

async function _handleEdit(schedule) {
  const recipients = _parseRecipients();
  if (!recipients.length) return Toast.error('Add at least one recipient');
  try {
    await ScheduleService.update(schedule.id, {
      name:            document.getElementById('sched-name').value.trim(),
      cron_expression: document.getElementById('sched-cron').value.trim(),
      recipients,
    });
    Modal.close();
    Toast.success('Schedule updated');
    _loadPage();
  } catch(err) { Toast.error(err.message); }
}

async function _toggle(schedule) {
  try {
    await ScheduleService.update(schedule.id, { is_active: !schedule.is_active });
    Toast.success(schedule.is_active ? 'Schedule paused' : 'Schedule resumed');
    _loadPage();
  } catch(err) { Toast.error(err.message); }
}

async function _trigger(id) {
  try {
    await ScheduleService.run(id);
    Toast.success('Report triggered — emails will be sent shortly');
  } catch(err) { Toast.error(err.message); }
}

function _delete(id) {
  Modal.confirm({
    title:        'Delete Schedule',
    message:      'This scheduled report will be permanently deleted.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await ScheduleService.delete(id);
        Toast.success('Schedule deleted');
        _loadPage();
      } catch(err) { Toast.error(err.message); }
    },
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

export const SchedulesFeature = {
  init() {
    Router.onEnter('schedules', () => {
      _list?.destroy();
      _list = new ScheduleList({
        items$,
        onTrigger: id => _trigger(id),
        onEdit:    schedule => _openEditModal(schedule),
        onToggle:  schedule => _toggle(schedule),
        onDelete:  id => _delete(id),
      });
      _list.mount(document.getElementById('schedules-list'));
      _loadPage();
    });

    document.getElementById('new-schedule-btn').addEventListener('click', _openNewModal);
  },
};
