// ===== Project Service =====
import { Http } from '../core/http.js';

export const ProjectService = {
  list: () => Http.get('/projects'),
  get: id => Http.get(`/projects/${encodeURIComponent(id)}`),
  create: name => Http.post('/projects', { name }),
  linkSource: (projectId, connectionId) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(connectionId)}`, {}),
  grantSource: (projectId, connectionId, userId) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(connectionId)}/grants/${encodeURIComponent(userId)}`, {}),
};
