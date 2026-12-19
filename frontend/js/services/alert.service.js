import { Http } from '../core/http.js';

export const AlertService = {
  list: () => Http.get('/alerts'),
  create: data => Http.post('/alerts', data),
  update: (id, data) => Http.put(`/alerts/${id}`, data),
  delete: id => Http.delete(`/alerts/${id}`),
};
