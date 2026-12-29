// ===== Queries Feature =====
import Fuse from 'fuse.js';

import { signal } from '../framework/signal.js';
import { Events } from '../framework/events.js';
import { Router } from '../core/router.js';
import { Toast } from '../ui/toast.js';
import { Modal } from '../ui/modal.js';
import { Utils } from '../core/utils.js';
import { QueryList } from '../components/QueryList.js';
import { QueryService } from '../services/query.service.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const items$    = signal(null);
let _allQueries = [];
let _fuse       = null;
let _list       = null;
let _listRequest = 0;

// ── Private ───────────────────────────────────────────────────────────────────

let _searchTerm = '';

function _updateSummary(shown) {
  const summary = document.getElementById('queries-summary');
  if (!summary) return;
  const total = _allQueries.length;
  if (_searchTerm && total) {
    summary.textContent = `${shown} of ${total} saved quer${total === 1 ? 'y' : 'ies'} match “${_searchTerm}”.`;
  } else if (total) {
    summary.textContent = `${total} saved quer${total === 1 ? 'y' : 'ies'} · Reopen in the editor or use in dashboard cards.`;
  } else {
    summary.textContent = 'Saved SQL queries you can reopen in the editor or use in dashboard cards.';
  }
}

function _applySearch(term = document.getElementById('queries-search').value.trim()) {
  _searchTerm = String(term || '').trim();
  const results = _searchTerm && _fuse
    ? _fuse.search(_searchTerm).map(r => r.item)
    : _allQueries;
  items$.set(results);
  _updateSummary(results.length);
}

function _resetScope() {
  _listRequest++;
  _allQueries = [];
  _fuse = null;
  _searchTerm = '';
  const input = document.getElementById('queries-search');
  if (input) input.value = '';
  items$.set(null);
  _updateSummary(0);
}

async function _loadPage() {
  const request = ++_listRequest;
  document.getElementById('queries-search').value = '';
  items$.set(null);
  try {
    const queries = await QueryService.list();
    if (request !== _listRequest) return;
    _allQueries = Array.isArray(queries) ? queries : [];
    _fuse = new Fuse(_allQueries, {
      keys: ['name', 'description', 'connection_name'],
      threshold: 0.35,
    });
    _applySearch('');
  } catch(err) {
    if (request !== _listRequest) return;
    _allQueries = [];
    _fuse = null;
    items$.set([]);
    Toast.error(err.message);
  }
}

function _openInEditor(id) {
  // Emit an event — editor.js handles the navigation and SQL injection.
  // This removes the direct import of EditorFeature from this module.
  Events.emit('query:open', { id });
}

function _delete(id) {
  Modal.confirm({
    title: 'Delete Query',
    message: 'This saved query will be permanently deleted.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await QueryService.delete(id);
        Toast.success('Query deleted');
        _loadPage();
      } catch(err) { Toast.error(err.message); }
    },
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

export const QueriesFeature = {
  init() {
    Router.onEnter('queries', () => {
      _list?.destroy();
      _list = new QueryList({
        items$,
        getSearchTerm: () => _searchTerm,
        onOpen:   id => _openInEditor(id),
        onDelete: id => _delete(id),
      });
      _list.mount(document.getElementById('queries-list'));
      _loadPage();
    });

    document.getElementById('queries-search').addEventListener('input', Utils.debounce(() => {
      // Read the live value: a page reload may clear the field before this runs.
      _applySearch();
    }, 200));

    // Refresh when a query is saved from the editor.
    Events.on('query:saved', _loadPage);
    Events.on('project:changed', _resetScope);
  },
};
