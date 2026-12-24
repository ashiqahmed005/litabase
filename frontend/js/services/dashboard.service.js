// ===== Dashboard Service =====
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

export const DashboardService = {
  list:           ()              => Http.get(`/dashboards${_scopeQuery()}`),
  get:            (id)            => Http.get(`/dashboards/${id}`),
  create:         (data)          => Http.post('/dashboards', _withProject(data)),
  createDraft:    (data)          => Http.post('/dashboards/draft', _withProject(data)),
  update:         (id, data)      => Http.put(`/dashboards/${id}`, data),
  delete:         (id)            => Http.delete(`/dashboards/${id}`),
  addWidget:      (id, data)      => Http.post(`/dashboards/${id}/widgets`, data),
  updateWidget:   (id, wId, data) => Http.put(`/dashboards/${id}/widgets/${wId}`, data),
  reorderWidgets: (id, widgets)   => Http.put(`/dashboards/${id}/widgets/order`, { widgets }),
  deleteWidget:   (id, wId)       => Http.delete(`/dashboards/${id}/widgets/${wId}`),
  listCharts:     (id)            => Http.get(`/dashboards/${id}/charts`),
  listRevisions:  (id)            => Http.get(`/dashboards/${id}/revisions`),
  getRevision:    (id, revisionId) => Http.get(`/dashboards/${id}/revisions/${revisionId}`),
  saveRevision:   (id, data)      => Http.post(`/dashboards/${id}/revisions`, data),
  restoreRevision: (id, revisionId, data) => Http.post(
    `/dashboards/${id}/revisions/${revisionId}/restore`, data
  ),
};
