import Fuse from 'fuse.js';

import { signal } from '../framework/signal.js';
import { Events } from '../framework/events.js';
import { Router } from '../core/router.js';
import { Store } from '../core/store.js';
import { Toast } from '../ui/toast.js';
import { Modal } from '../ui/modal.js';
import { Utils } from '../core/utils.js';
import { ModelList } from '../components/ModelList.js';
import { ModelService } from '../services/model.service.js';

const items$ = signal(null);
const loadError$ = signal(null);
let _allModels = [];
let _fuse = null;
let _list = null;
let _listRequest = 0;
let _hasLoadedModels = false;

function _applySearch(term = document.getElementById('models-search').value.trim()) {
  items$.set(term && _fuse ? _fuse.search(term).map(result => result.item) : _allModels);
}

function _resetScope() {
  _listRequest++;
  _allModels = [];
  _fuse = null;
  _hasLoadedModels = false;
  loadError$.set(null);
  const input = document.getElementById('models-search');
  if (input) input.value = '';
  items$.set(null);
}

async function _loadPage() {
  const request = ++_listRequest;
  loadError$.set(null);
  if (!_hasLoadedModels) items$.set(null);
  try {
    const models = await ModelService.list();
    if (request !== _listRequest) return;
    _allModels = Array.isArray(models) ? models : [];
    _hasLoadedModels = true;
    _fuse = new Fuse(_allModels, {
      keys: ['name', 'description', 'connection_name'],
      threshold: 0.35,
    });
    _applySearch();
  } catch (err) {
    if (request !== _listRequest) return;
    loadError$.set('Could not load data models. Try again.');
    if (items$.get() === null) items$.set([]);
    Toast.error(err.message);
  }
}

function _openInEditor(id) {
  Events.emit('model:open', { id });
}

function _delete(id) {
  Modal.confirm({
    title: 'Delete Data Model',
    message: 'This data model will be permanently deleted.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await ModelService.delete(id);
        Toast.success('Data model deleted');
        _loadPage();
      } catch (err) { Toast.error(err.message); }
    },
  });
}

export const ModelsFeature = {
  init() {
    Router.onEnter('models', () => {
      const user = Store.getUser();
      _list?.destroy();
      _list = new ModelList({
        items$,
        loadError$,
        currentUserId: user?.id,
        isAdmin: user?.role === 'admin',
        onOpen: id => _openInEditor(id),
        onDelete: id => _delete(id),
        onRetry: _loadPage,
      });
      _list.mount(document.getElementById('models-list'));
      _loadPage();
    });

    document.getElementById('models-search').addEventListener('input', Utils.debounce(() => {
      _applySearch();
    }, 200));

    Events.on('model:saved', _loadPage);
    Events.on('project:changed', _resetScope);
  },
};
