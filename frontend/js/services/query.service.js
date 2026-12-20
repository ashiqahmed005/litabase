// ===== Query Service =====
import { Http } from '../core/http.js';

export const QueryService = {
  list:     ()             => Http.get('/queries'),
  history:  ()             => Http.get('/queries/history'),
  get:      (id)           => Http.get(`/queries/${id}`),
  run:      (connId, sql, signal, parameters) => Http.post('/queries/run', {
    connection_id: connId, sql, ...(parameters === undefined ? {} : { parameters }),
  }, signal),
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
  create:   (data)         => Http.post('/queries', data),
  update:   (id, data)     => Http.put(`/queries/${id}`, data),
  delete:   (id)           => Http.delete(`/queries/${id}`),
};
