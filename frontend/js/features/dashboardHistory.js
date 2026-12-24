// ===== Page History Feature =====
// Explicit page versions: save the current draft, preview a saved version
// without running queries, and restore it into the draft.
import { h } from '../core/dom.js';
import { Utils } from '../core/utils.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { DashboardService } from '../services/dashboard.service.js';
import { CHART_TYPE_LABELS } from '../charts/registry.js';

const TYPE_LABELS = CHART_TYPE_LABELS;

function _stateBox(message, role = 'status') {
  return h('div', {
    class: 'empty-state history-state',
    role,
    ...(role === 'status' ? { 'aria-live': 'polite' } : {}),
  }, h('p', {}, message));
}

function _configSummary(placement) {
  const config = placement.chart_config || {};
  const parts = [];
  if (config.x_column) parts.push(`X: ${config.x_column}`);
  const yColumns = Array.isArray(config.y_columns) ? config.y_columns.filter(Boolean) : [];
  if (yColumns.length > 1) {
    parts.push(`Y: ${yColumns.join(', ')}`);
  } else if (config.y_column) {
    parts.push(`${placement.chart_type === 'metric' ? 'Field' : 'Y'}: ${config.y_column}`);
  }
  if (config.unit) parts.push(`Unit: ${config.unit}`);
  if (config.number_format === 'compact') parts.push('Compact numbers');
  if (config.x_label) parts.push(`X label: ${config.x_label}`);
  if (config.y_label) parts.push(`Y label: ${config.y_label}`);
  if (config.show_legend === true) parts.push('Legend shown');
  if (config.show_legend === false) parts.push('Legend hidden');
  if (config.legend_position) parts.push(`Legend: ${config.legend_position}`);
  if (config.show_grid === false) parts.push('Grid hidden');
  if (Array.isArray(config.combo_line_columns) && config.combo_line_columns.length) {
    parts.push(`Line: ${config.combo_line_columns.join(', ')}`);
  }
  return parts.join(' · ');
}

function _placementEl(placement) {
  const isChart = placement.kind === 'chart';
  const typeLabel = TYPE_LABELS[placement.chart_type] || placement.chart_type || 'Card';
  const summary = isChart ? _configSummary(placement) : '';
  return h('li', { class: 'history-placement' },
    h('div', { class: 'history-placement-head' },
      h('span', { class: 'history-placement-title' }, placement.title || 'Untitled card'),
      h('span', { class: 'badge badge-info' }, typeLabel),
      isChart ? h('span', { class: 'history-placement-version' }, `Chart v${placement.chart_revision}`) : null,
    ),
    !isChart ? h('p', { class: 'history-placement-text' }, placement.chart_config?.content || '') : null,
    summary ? h('p', { class: 'history-placement-config' }, summary) : null,
  );
}

async function _open(dashboardId, { onChanged } = {}) {
  let listRequest = 0;
  let previewRequest = 0;
  let actionBusy = false;
  const state = {
    draftVersion: null,
    revisions: [],
    selectedId: null,
    listState: 'loading',
    listError: '',
    previewState: 'loading',
    preview: null,
    previewError: '',
    confirmingRestore: false,
  };

  const noteInput = h('input', {
    class: 'form-input',
    id: 'history-note',
    maxlength: 500,
    placeholder: 'Optional note (e.g. Q4 review)',
  });
  const saveBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'history-save-btn', disabled: 'disabled',
    onClick: () => save(),
  }, 'Save version');
  const refreshBtn = h('button', {
    type: 'button', class: 'btn btn-secondary btn-sm', id: 'history-refresh-btn',
    onClick: () => refreshVersions({ focusAfterLoad: true }),
  }, 'Refresh');
  const statusEl = h('p', { id: 'history-status', class: 'history-status', role: 'status', 'aria-live': 'polite' });
  const errorEl = h('div', { id: 'history-error', class: 'history-error hidden', role: 'alert' });
  const listEl = h('div', { id: 'history-list', class: 'history-list', role: 'list' });
  const previewEl = h('div', { id: 'history-preview', class: 'history-preview' });

  const root = h('div', { class: 'dashboard-history' },
    h('section', { class: 'history-save', 'aria-labelledby': 'history-save-title' },
      h('div', { class: 'history-save-copy' },
        h('h3', { id: 'history-save-title', class: 'history-section-title' }, 'Save current draft'),
        h('p', { class: 'form-hint' }, 'Creates an immutable version with pinned chart versions. Saving does not publish or share the dashboard.'),
      ),
      h('div', { class: 'history-save-form' },
        h('label', { for: 'history-note', class: 'sr-only' }, 'Version note'),
        noteInput,
        saveBtn,
      ),
    ),
    statusEl,
    errorEl,
    h('div', { class: 'history-layout' },
      h('section', { class: 'history-list-panel', 'aria-label': 'Saved versions' },
        h('div', { class: 'history-panel-header' },
          h('h3', { class: 'history-section-title' }, 'Saved versions'),
          refreshBtn,
        ),
        listEl,
      ),
      h('section', { class: 'history-preview-panel', 'aria-label': 'Version preview' }, previewEl),
    ),
  );

  function clearError() {
    errorEl.replaceChildren();
    errorEl.classList.add('hidden');
  }

  function showError(message, { refresh = false } = {}) {
    const children = [h('span', {}, message)];
    if (refresh) {
      children.push(h('button', {
        type: 'button', class: 'btn btn-secondary btn-sm',
        onClick: () => refreshVersions({ focusAfterLoad: true }),
      }, 'Refresh versions'));
    }
    errorEl.replaceChildren(...children);
    errorEl.classList.remove('hidden');
  }

  function syncButtons() {
    saveBtn.disabled = actionBusy || state.listState !== 'ready' || state.draftVersion == null;
    refreshBtn.disabled = actionBusy || state.listState === 'loading';
    root.querySelectorAll('[data-history-action]').forEach(button => {
      const action = button.dataset.historyAction;
      if (action === 'cancel-restore') {
        button.disabled = actionBusy;
        return;
      }
      if (actionBusy) {
        button.disabled = true;
        return;
      }
      button.disabled = state.previewState !== 'ready';
    });
  }

  function updateListSelection() {
    listEl.querySelectorAll('[data-revision-id]').forEach(button => {
      const selected = button.dataset.revisionId === state.selectedId;
      button.classList.toggle('history-revision--selected', selected);
      if (selected) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }

  function renderList() {
    listEl.replaceChildren();
    if (state.listState === 'loading') {
      listEl.appendChild(_stateBox('Loading versions…'));
      return;
    }
    if (state.listState === 'error') {
      const box = _stateBox(state.listError, 'alert');
      box.appendChild(h('button', {
        type: 'button', class: 'btn btn-secondary btn-sm',
        onClick: () => refreshVersions({ focusAfterLoad: true }),
      }, 'Try again'));
      listEl.appendChild(box);
      return;
    }
    if (!state.revisions.length) {
      listEl.appendChild(_stateBox('No saved versions yet. Save the current draft to start history.'));
      return;
    }
    state.revisions.forEach(revision => {
      const selected = revision.id === state.selectedId;
      const cardCount = Number(revision.placement_count) || 0;
      const meta = [
        revision.title || 'Untitled dashboard',
        `${cardCount} ${cardCount === 1 ? 'card' : 'cards'}`,
        revision.created_by_name || null,
      ].filter(Boolean).join(' · ');
      const button = h('button', {
        type: 'button',
        class: `history-revision${selected ? ' history-revision--selected' : ''}`,
        'data-revision-id': revision.id,
        'aria-current': selected ? 'true' : null,
        onClick: () => selectRevision(revision.id),
      },
      h('span', { class: 'history-revision-head' },
        h('strong', {}, `Version ${revision.revision}`),
        h('time', { class: 'history-revision-date', datetime: revision.created_at },
          Utils.formatDate(revision.created_at)),
      ),
      revision.note ? h('span', { class: 'history-revision-note' }, revision.note) : null,
      h('span', { class: 'history-revision-meta' }, meta));
      listEl.appendChild(h('div', { role: 'listitem' }, button));
    });
  }

  function renderPreview() {
    previewEl.replaceChildren();
    if (state.previewState === 'loading') {
      previewEl.setAttribute('aria-busy', 'true');
      previewEl.appendChild(_stateBox('Loading version preview…'));
      return;
    }
    previewEl.setAttribute('aria-busy', 'false');
    if (state.previewState === 'error') {
      const box = _stateBox(state.previewError, 'alert');
      if (state.selectedId) {
        box.appendChild(h('button', {
          type: 'button', class: 'btn btn-secondary btn-sm', 'data-preview-retry': 'true',
          onClick: () => selectRevision(state.selectedId, { focusPreview: true }),
        }, 'Try again'));
      }
      previewEl.appendChild(box);
      return;
    }
    if (state.previewState === 'empty' || !state.preview) {
      previewEl.appendChild(_stateBox(
        'Saved versions appear here to preview. Previews show card settings without running queries.'
      ));
      return;
    }

    const preview = state.preview;
    const placements = Array.isArray(preview.placements) ? preview.placements : [];
    const savedMeta = [
      `Saved ${Utils.formatDate(preview.created_at)}`,
      preview.created_by_name ? `by ${preview.created_by_name}` : null,
      `${placements.length} ${placements.length === 1 ? 'card' : 'cards'}`,
    ].filter(Boolean).join(' · ');

    const restoreArea = h('div', { class: 'history-restore' });
    if (!state.confirmingRestore) {
      restoreArea.append(
        h('p', { class: 'form-hint' }, `Restoring copies version ${preview.revision} into the current draft without changing saved history or publishing.`),
        h('button', {
          type: 'button', class: 'btn btn-secondary', 'data-history-action': 'restore',
          onClick: () => {
            state.confirmingRestore = true;
            renderPreview();
            syncButtons();
            previewEl.querySelector('[data-history-action="cancel-restore"]')?.focus();
          },
        }, 'Restore this version'),
      );
    } else {
      restoreArea.appendChild(h('div', {
        class: 'history-restore-confirm', role: 'group',
        'aria-label': `Confirm restoring version ${preview.revision}`,
      },
      h('p', {}, `Restore version ${preview.revision} into the current draft? If the draft differs from the latest saved version, it is saved automatically before restoring.`),
      h('div', { class: 'history-restore-actions' },
        h('button', {
          type: 'button', class: 'btn btn-secondary', 'data-history-action': 'cancel-restore',
          onClick: () => {
            state.confirmingRestore = false;
            renderPreview();
            syncButtons();
            previewEl.querySelector('[data-history-action="restore"]')?.focus();
          },
        }, 'Cancel'),
        h('button', {
          type: 'button', class: 'btn btn-primary', 'data-history-action': 'confirm-restore',
          onClick: () => restore(),
        }, `Restore version ${preview.revision}`),
      )));
    }

    previewEl.append(
      h('div', { class: 'history-preview-head' },
        h('div', {},
          h('p', { class: 'history-preview-eyebrow' }, `Version ${preview.revision}`),
          h('h3', { class: 'history-preview-title' }, preview.title || 'Untitled dashboard'),
          h('p', { class: 'history-preview-meta' }, savedMeta),
        ),
      ),
      preview.description ? h('p', { class: 'history-preview-description' }, preview.description) : null,
      preview.note ? h('p', { class: 'history-preview-note' },
        h('strong', {}, 'Note: '), preview.note) : null,
      h('p', { class: 'form-hint' }, 'Preview lists saved card settings only. It does not run queries or show data.'),
      placements.length
        ? h('ol', { class: 'history-placement-list' }, placements.map(_placementEl))
        : h('p', { class: 'form-hint' }, 'This version has no cards.'),
      restoreArea,
    );
  }

  async function selectRevision(revisionId, { focusPreview = false } = {}) {
    const revision = state.revisions.find(item => item.id === revisionId);
    if (!revision) return;
    state.selectedId = revisionId;
    state.confirmingRestore = false;
    updateListSelection();
    state.previewState = 'loading';
    state.preview = null;
    state.previewError = '';
    renderPreview();
    syncButtons();
    const request = ++previewRequest;
    try {
      const preview = await DashboardService.getRevision(dashboardId, revisionId);
      if (request !== previewRequest || !Modal.owns(root) || state.selectedId !== revisionId) return;
      state.preview = preview;
      state.previewState = 'ready';
      renderPreview();
      syncButtons();
    } catch (error) {
      if (request !== previewRequest || !Modal.owns(root) || state.selectedId !== revisionId) return;
      state.previewError = error?.status === 403 || error?.status === 404
        ? 'This version is unavailable or its source access was revoked.'
        : 'Could not load this version preview. Try again.';
      state.previewState = 'error';
      renderPreview();
      syncButtons();
    } finally {
      if (focusPreview && Modal.owns(root) && state.selectedId === revisionId) {
        previewEl.querySelector('[data-history-action="restore"], [data-preview-retry]')?.focus();
      }
    }
  }

  async function loadList({ selectedId = state.selectedId, focusAfterLoad = false } = {}) {
    const request = ++listRequest;
    previewRequest += 1;
    clearError();
    state.listState = 'loading';
    state.previewState = 'loading';
    state.preview = null;
    state.confirmingRestore = false;
    renderList();
    renderPreview();
    syncButtons();
    try {
      const data = await DashboardService.listRevisions(dashboardId);
      if (request !== listRequest || !Modal.owns(root)) return;
      const revisions = Array.isArray(data?.revisions) ? data.revisions : [];
      const draftVersion = Number(data?.draft_version);
      state.draftVersion = Number.isFinite(draftVersion) ? draftVersion : null;
      state.revisions = revisions;
      state.listState = 'ready';
      const preferred = selectedId && revisions.some(revision => revision.id === selectedId)
        ? selectedId
        : revisions[0]?.id ?? null;
      state.selectedId = preferred;
      renderList();
      if (!preferred) {
        state.previewState = 'empty';
        renderPreview();
        syncButtons();
        return;
      }
      await selectRevision(preferred);
    } catch (error) {
      if (request !== listRequest || !Modal.owns(root)) return;
      state.draftVersion = null;
      state.revisions = [];
      state.selectedId = null;
      state.listState = 'error';
      state.listError = error?.status === 403 || error?.status === 404
        ? 'Version history is unavailable or your access changed.'
        : 'Could not load version history. Try again.';
      state.previewState = 'error';
      state.previewError = state.listError;
      renderList();
      renderPreview();
      syncButtons();
    } finally {
      if (focusAfterLoad && Modal.owns(root)) {
        listEl.querySelector('button')?.focus();
      }
    }
  }

  async function refreshVersions({ focusAfterLoad = false } = {}) {
    if (actionBusy) return;
    await loadList({ selectedId: state.selectedId, focusAfterLoad });
  }

  function handleActionError(error, fallback) {
    const message = error?.message || fallback;
    const stale = error?.status === 409 && /changed|refresh/i.test(message);
    showError(stale ? `${message} Refresh versions, then try again.` : message, { refresh: stale });
  }

  async function save() {
    if (actionBusy || state.listState !== 'ready') return;
    if (state.draftVersion == null) {
      showError('Refresh versions before saving.', { refresh: true });
      return;
    }
    actionBusy = true;
    clearError();
    statusEl.textContent = '';
    saveBtn.textContent = 'Saving…';
    syncButtons();
    const note = noteInput.value.trim();
    try {
      const saved = await DashboardService.saveRevision(dashboardId, {
        expected_draft_version: state.draftVersion,
        note: note || null,
      });
      if (!Modal.owns(root)) return;
      noteInput.value = '';
      statusEl.textContent = `Version ${saved.revision} saved.`;
      await loadList({ selectedId: saved.id });
    } catch (error) {
      if (!Modal.owns(root)) return;
      handleActionError(error, 'Could not save this version.');
    } finally {
      actionBusy = false;
      saveBtn.textContent = 'Save version';
      if (Modal.owns(root)) syncButtons();
    }
  }

  async function restore() {
    if (actionBusy || state.previewState !== 'ready' || !state.preview) return;
    if (state.draftVersion == null) {
      showError('Refresh versions before restoring.', { refresh: true });
      return;
    }
    const preview = state.preview;
    actionBusy = true;
    clearError();
    const confirmBtn = previewEl.querySelector('[data-history-action="confirm-restore"]');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Restoring…';
    }
    syncButtons();
    try {
      const restored = await DashboardService.restoreRevision(dashboardId, preview.id, {
        expected_draft_version: state.draftVersion,
      });
      if (!Modal.owns(root)) return;
      Modal.close();
      if (restored?.before_restore_revision != null) {
        Toast.info(`Saved version ${restored.before_restore_revision} before restoring.`);
      }
      Toast.success(`Restored version ${preview.revision}.`);
      try {
        await onChanged?.();
      } catch {
        Toast.error('Version restored, but the dashboard could not reload. Refresh the page.');
      }
    } catch (error) {
      if (!Modal.owns(root)) return;
      state.confirmingRestore = false;
      state.previewState = 'ready';
      renderPreview();
      syncButtons();
      handleActionError(error, 'Could not restore this version.');
    } finally {
      actionBusy = false;
      if (Modal.owns(root)) syncButtons();
    }
  }

  Modal.open('Page history', root, { wide: true });
  syncButtons();
  await loadList();
}

export const DashboardHistoryFeature = {
  open(dashboardId, options) {
    return _open(dashboardId, options);
  },
};
