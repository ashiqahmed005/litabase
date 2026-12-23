import { Http } from '../core/http.js';
import { Store } from '../core/store.js';

function _scopeQuery() {
  const id = Store.getActiveProjectId();
  return id ? `?project_id=${encodeURIComponent(id)}` : '?scope=legacy';
}

function _withProject(data) {
  const id = Store.getActiveProjectId();
  if (!id || !data || Object.prototype.hasOwnProperty.call(data, 'project_id')) return data;
  return { ...data, project_id: id };
}

export const ModelService = {
  list: () => Http.get(`/models${_scopeQuery()}`),
  get: id => Http.get(`/models/${id}`),
  create: data => Http.post('/models', _withProject(data)),
  update: (id, data) => Http.put(`/models/${id}`, data),
  delete: id => Http.delete(`/models/${id}`),
};
