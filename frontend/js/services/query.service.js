// ===== Query Service =====
import { Http } from '../core/http.js';

export const QueryService = {
  list:     ()             => Http.get('/queries'),
  get:      (id)           => Http.get(`/queries/${id}`),
  run:      (connId, sql, signal) => Http.post('/queries/run', { connection_id: connId, sql }, signal),
  runSaved: (id, widgetId, filters) => Http.post(`/queries/${id}/run`, {
    widget_id: widgetId,
    ...(Array.isArray(filters) && filters.length ? { filters } : {}),
  }),
  create:   (data)         => Http.post('/queries', data),
  update:   (id, data)     => Http.put(`/queries/${id}`, data),
  delete:   (id)           => Http.delete(`/queries/${id}`),
};
