// ===== Query Service =====
import { Http } from '../core/http.js';

export const QueryService = {
  list:     ()             => Http.get('/queries'),
  get:      (id)           => Http.get(`/queries/${id}`),
  run:      (connId, sql)  => Http.post('/queries/run', { connection_id: connId, sql }),
  runSaved: (id, widgetId) => Http.post(`/queries/${id}/run`, { widget_id: widgetId }),
  create:   (data)         => Http.post('/queries', data),
  update:   (id, data)     => Http.put(`/queries/${id}`, data),
  delete:   (id)           => Http.delete(`/queries/${id}`),
};
