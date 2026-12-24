import { Http } from '../core/http.js';

export const AgentService = {
  catalog: () => Http.get('/agents/catalog'),
  list: () => Http.get('/agents'),
  create: data => Http.post('/agents', data),
  enable: (id, data) => Http.post(`/agents/${encodeURIComponent(id)}/enable`, data),
  revoke: id => Http.delete(`/agents/${encodeURIComponent(id)}`),
};
