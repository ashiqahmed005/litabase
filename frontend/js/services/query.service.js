// ===== Query Service =====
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

export const QueryService = {
  list:     ()             => Http.get(`/queries${_scopeQuery()}`),
  history:  ()             => Http.get('/queries/history'),
  get:      (id)           => Http.get(`/queries/${id}`),
  run:      (connId, sql, signal, parameters) => {
    const id = Store.getActiveProjectId();
    return Http.post('/queries/run', {
      connection_id: connId, sql,
      ...(id ? { project_id: id } : {}),
      ...(parameters === undefined ? {} : { parameters }),
    }, signal);
  },
  runSaved: (id, widgetId, filtersOrParameters) => {
    const body = widgetId
      ? {
        widget_id: widgetId,
        ...(Array.isArray(filtersOrParameters) && filtersOrParameters.length
          ? { filters: filtersOrParameters }
          : {}),
      }
      : filtersOrParameters === undefined ? {} : { parameters: filtersOrParameters };
    return Http.post(`/queries/${id}/run`, body);
  },
  create:   (data)         => Http.post('/queries', _withProject(data)),
  update:   (id, data)     => Http.put(`/queries/${id}`, data),
  delete:   (id)           => Http.delete(`/queries/${id}`),
};
