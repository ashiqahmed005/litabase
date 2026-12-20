import { Http } from '../core/http.js';

export const ModelService = {
  list: () => Http.get('/models'),
  get: id => Http.get(`/models/${id}`),
  create: data => Http.post('/models', data),
  update: (id, data) => Http.put(`/models/${id}`, data),
  delete: id => Http.delete(`/models/${id}`),
};
