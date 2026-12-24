// ===== Project Service =====
import { Http } from '../core/http.js';

export const ProjectService = {
  list: () => Http.get('/projects'),
  get: id => Http.get(`/projects/${encodeURIComponent(id)}`),
  create: name => Http.post('/projects', { name }),
  members: projectId => Http.get(`/projects/${encodeURIComponent(projectId)}/members`),
  setMember: (projectId, userId, role) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, { role }),
  removeMember: (projectId, userId) =>
    Http.delete(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`),
  sources: projectId => Http.get(`/projects/${encodeURIComponent(projectId)}/sources`),
  publications: projectId => Http.get(`/projects/${encodeURIComponent(projectId)}/publications`),
  publishDashboard: (projectId, dashboardId, dashboardSnapshot) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/publications/${encodeURIComponent(dashboardId)}`, {
      dashboard_snapshot: dashboardSnapshot,
    }),
  withdrawDashboard: (projectId, dashboardId) =>
    Http.delete(`/projects/${encodeURIComponent(projectId)}/publications/${encodeURIComponent(dashboardId)}`),
  dashboards: projectId => Http.get(`/dashboards?project_id=${encodeURIComponent(projectId)}`),
  linkSource: (projectId, connectionId) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(connectionId)}`, {}),
  grantSource: (projectId, connectionId, userId) =>
    Http.put(`/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(connectionId)}/grants/${encodeURIComponent(userId)}`, {}),
};
