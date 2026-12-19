// ===== Query Service =====
import { Http } from '../core/http.js';

export const QueryService = {
  list:     ()             => Http.get('/queries'),
  get:      (id)           => Http.get(`/queries/${id}`),
  run:      (connId, sql, signal, parameters) => Http.post('/queries/run', {
    connection_id: connId, sql, ...(parameters === undefined ? {} : { parameters }),
  }, signal),
  runSaved: (id, widgetId, parameters) => Http.post(`/queries/${id}/run`, {
    ...(widgetId ? { widget_id: widgetId } : {}), ...(parameters === undefined ? {} : { parameters }),
  }),
  create:   (data)         => Http.post('/queries', data),
  update:   (id, data)     => Http.put(`/queries/${id}`, data),
  delete:   (id)           => Http.delete(`/queries/${id}`),
};
