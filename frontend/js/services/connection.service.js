// ===== Connection Service =====
// Wraps HTTP calls with a project-scoped cache so navigating editor ↔ connections
// page doesn't fire a redundant request for the same scope.
import { Http } from '../core/http.js';
import { Store } from '../core/store.js';

const _cache = new Map();

function _invalidate() { _cache.clear(); }

function _projectQuery() {
  const id = Store.getActiveProjectId();
  return id ? `?project_id=${encodeURIComponent(id)}` : '';
}

function _withProject(path) {
  return `${path}${_projectQuery()}`;
}

export const ConnectionService = {
  async list() {
    const key = Store.getActiveProjectId() || 'legacy';
    if (!_cache.has(key)) {
      const promise = Http.get(_withProject('/connections')).catch(error => {
        _cache.delete(key);
        throw error;
      });
      _cache.set(key, promise);
    }
    return _cache.get(key);
  },
  async create(data) {
    const result = await Http.post('/connections', data);
    _invalidate();
    return result;
  },
  test:    (id) => Http.post(_withProject(`/connections/${id}/test`)),
  tables:  (id, options = {}) => {
    const params = new URLSearchParams();
    const projectId = Store.getActiveProjectId();
    if (projectId) params.set('project_id', projectId);
    if (options.search) params.set('search', String(options.search));
    if (options.limit !== undefined && options.limit !== null) params.set('limit', String(options.limit));
    if (options.offset !== undefined && options.offset !== null) params.set('offset', String(options.offset));
    const query = params.toString();
    return Http.get(`/connections/${id}/tables${query ? `?${query}` : ''}`);
  },
  schema:  (id, signal) => Http.get(_withProject(`/connections/${id}/schema`), signal),
  columns: (id, { schema, table }) => {
    const params = new URLSearchParams({ table });
    if (schema) params.set('schema', schema);
    const projectId = Store.getActiveProjectId();
    if (projectId) params.set('project_id', projectId);
    return Http.get(`/connections/${id}/columns?${params.toString()}`);
  },
  preview: (id, { schema, table }) => {
    const projectId = Store.getActiveProjectId();
    return Http.post(`/connections/${id}/preview`, {
      ...(schema ? { schema } : {}),
      table,
      ...(projectId ? { project_id: projectId } : {}),
    });
  },
  tableDraft: (id, { schema, table }) => {
    const projectId = Store.getActiveProjectId();
    return Http.post(`/connections/${id}/table-draft`, {
      ...(schema ? { schema } : {}),
      table,
      ...(projectId ? { project_id: projectId } : {}),
    });
  },
  previewTableDraft: (id, { schema, table, card, includeCounts = false }) => {
    const projectId = Store.getActiveProjectId();
    return Http.post(`/connections/${id}/table-draft/preview`, {
      ...(schema ? { schema } : {}),
      table,
      ...(projectId ? { project_id: projectId } : {}),
      card,
      ...(includeCounts ? { include_counts: true } : {}),
    });
  },
  visibility: (id) => Http.get(`/connections/${id}/visibility`),
  updateVisibility: (id, data) => Http.put(`/connections/${id}/visibility`, data),
  async delete(id) {
    await Http.delete(`/connections/${id}`);
    _invalidate();
  },
  invalidate: _invalidate,
};
