import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(),
}));
vi.mock('../../js/core/http.js', () => ({ Http: http }));

import { Store } from '../../js/core/store.js';
import { DashboardService } from '../../js/services/dashboard.service.js';
import { QueryService } from '../../js/services/query.service.js';
import { ConnectionService } from '../../js/services/connection.service.js';

describe('project-scoped frontend services', () => {
  beforeEach(() => {
    Store.setUser(null);
    Store.clearProjectScope();
    http.get.mockReset().mockResolvedValue([]);
    http.post.mockReset().mockResolvedValue({});
    http.put.mockReset();
    http.delete.mockReset();
    ConnectionService.invalidate();
  });

  it('keeps legacy list, run and create requests scoped to legacy dashboards', () => {
    DashboardService.list();
    DashboardService.create({ name: 'Legacy' });
    QueryService.list();
    QueryService.create({ name: 'Legacy query', sql_text: 'SELECT 1' });
    QueryService.run('connection-1', 'SELECT 1');

    expect(http.get).toHaveBeenCalledWith('/dashboards?scope=legacy');
    expect(http.get).toHaveBeenCalledWith('/queries?scope=legacy');
    expect(http.post).toHaveBeenCalledWith('/dashboards', { name: 'Legacy' });
    expect(http.post).toHaveBeenCalledWith('/queries', { name: 'Legacy query', sql_text: 'SELECT 1' });
    expect(http.post).toHaveBeenCalledWith('/queries/run', {
      connection_id: 'connection-1', sql: 'SELECT 1',
    }, undefined);
  });

  it('scopes lists, creations and ad-hoc runs to the active project', () => {
    Store.setActiveProjectId('project-1');
    DashboardService.list();
    DashboardService.create({ name: 'Sales' });
    DashboardService.create({ name: 'Explicit', project_id: 'project-2' });
    QueryService.list();
    QueryService.create({ name: 'Orders', sql_text: 'SELECT 1' });
    QueryService.run('connection-1', 'SELECT 1');

    expect(http.get).toHaveBeenCalledWith('/dashboards?project_id=project-1');
    expect(http.get).toHaveBeenCalledWith('/queries?project_id=project-1');
    expect(http.post).toHaveBeenCalledWith('/dashboards', { name: 'Sales', project_id: 'project-1' });
    expect(http.post).toHaveBeenCalledWith('/dashboards', { name: 'Explicit', project_id: 'project-2' });
    expect(http.post).toHaveBeenCalledWith('/queries', {
      name: 'Orders', sql_text: 'SELECT 1', project_id: 'project-1',
    });
    expect(http.post).toHaveBeenCalledWith('/queries/run', {
      connection_id: 'connection-1', sql: 'SELECT 1', project_id: 'project-1',
    }, undefined);
  });

  it('caches connection lists independently per project and passes project context to metadata calls', async () => {
    Store.setActiveProjectId('project-1');
    http.get.mockImplementation(async path => {
      if (path === '/connections?project_id=project-1') return [{ id: 'one' }];
      if (path === '/connections?project_id=project-2') return [{ id: 'two' }];
      return [];
    });

    const first = ConnectionService.list();
    const same = ConnectionService.list();
    await expect(first).resolves.toEqual([{ id: 'one' }]);
    await expect(same).resolves.toEqual([{ id: 'one' }]);
    expect(http.get).toHaveBeenCalledTimes(1);

    Store.setActiveProjectId('project-2');
    await expect(ConnectionService.list()).resolves.toEqual([{ id: 'two' }]);
    expect(http.get).toHaveBeenCalledWith('/connections?project_id=project-2');

    ConnectionService.tables('conn-1');
    ConnectionService.tables('conn-1', { search: 'orders "EU"', limit: 25, offset: 50 });
    ConnectionService.columns('conn-1', { schema: 'public', table: 'orders' });
    ConnectionService.preview('conn-1', { schema: 'public', table: 'orders' });

    expect(http.get).toHaveBeenCalledWith('/connections/conn-1/tables?project_id=project-2');
    expect(http.get).toHaveBeenCalledWith(
      '/connections/conn-1/tables?project_id=project-2&search=orders+%22EU%22&limit=25&offset=50'
    );
    expect(http.get).toHaveBeenCalledWith('/connections/conn-1/columns?table=orders&schema=public&project_id=project-2');
    expect(http.post).toHaveBeenCalledWith('/connections/conn-1/preview', {
      schema: 'public', table: 'orders', project_id: 'project-2',
    });

    http.post.mockResolvedValueOnce({ id: 'new' });
    await ConnectionService.create({ name: 'New' });
    await ConnectionService.list();
    expect(http.get).toHaveBeenLastCalledWith('/connections?project_id=project-2');
  });

  it('omits project context for unscoped metadata calls', () => {
    ConnectionService.tables('conn-1');
    ConnectionService.preview('conn-1', { table: 'orders' });

    expect(http.get).toHaveBeenCalledWith('/connections/conn-1/tables');
    expect(http.post).toHaveBeenCalledWith('/connections/conn-1/preview', { table: 'orders' });
  });

  it('sends optional exact row counts only when requested for table draft previews', () => {
    Store.setActiveProjectId('project-1');
    ConnectionService.previewTableDraft('conn-1', {
      table: 'orders', card: { kind: 'metric' }, includeCounts: true,
    });
    ConnectionService.previewTableDraft('conn-1', {
      table: 'orders', card: { kind: 'metric' },
    });

    expect(http.post).toHaveBeenNthCalledWith(1, '/connections/conn-1/table-draft/preview', {
      table: 'orders', project_id: 'project-1', card: { kind: 'metric' }, include_counts: true,
    });
    expect(http.post).toHaveBeenNthCalledWith(2, '/connections/conn-1/table-draft/preview', {
      table: 'orders', project_id: 'project-1', card: { kind: 'metric' },
    });
  });

  it('scopes table draft inspection, previews and idempotent saves to the project', () => {
    Store.setActiveProjectId('project-1');
    ConnectionService.tableDraft('conn-1', { schema: 'public', table: 'orders' });
    ConnectionService.previewTableDraft('conn-1', {
      table: 'orders',
      card: { kind: 'metric' },
    });
    DashboardService.createDraft({ name: 'Orders draft' });
    DashboardService.createDraft({ name: 'Explicit', project_id: 'project-2' });

    expect(http.post).toHaveBeenNthCalledWith(1, '/connections/conn-1/table-draft', {
      schema: 'public', table: 'orders', project_id: 'project-1',
    });
    expect(http.post).toHaveBeenNthCalledWith(2, '/connections/conn-1/table-draft/preview', {
      table: 'orders', project_id: 'project-1', card: { kind: 'metric' },
    });
    expect(http.post).toHaveBeenNthCalledWith(3, '/dashboards/draft', {
      name: 'Orders draft', project_id: 'project-1',
    });
    expect(http.post).toHaveBeenNthCalledWith(4, '/dashboards/draft', {
      name: 'Explicit', project_id: 'project-2',
    });

    Store.clearProjectScope();
    ConnectionService.tableDraft('conn-1', { table: 'orders' });
    ConnectionService.previewTableDraft('conn-1', { table: 'orders', card: { kind: 'metric' } });
    expect(http.post).toHaveBeenNthCalledWith(5, '/connections/conn-1/table-draft', { table: 'orders' });
    expect(http.post).toHaveBeenNthCalledWith(6, '/connections/conn-1/table-draft/preview', {
      table: 'orders', card: { kind: 'metric' },
    });
  });

  it('uses dashboard chart and revision endpoints for version history and reuse', () => {
    DashboardService.listCharts('dash-1');
    DashboardService.listRevisions('dash-1');
    DashboardService.getRevision('dash-1', 'rev-2');
    DashboardService.saveRevision('dash-1', { expected_draft_version: 3, note: 'Q4' });
    DashboardService.restoreRevision('dash-1', 'rev-2', { expected_draft_version: 4 });

    expect(http.get).toHaveBeenCalledWith('/dashboards/dash-1/charts');
    expect(http.get).toHaveBeenCalledWith('/dashboards/dash-1/revisions');
    expect(http.get).toHaveBeenCalledWith('/dashboards/dash-1/revisions/rev-2');
    expect(http.post).toHaveBeenCalledWith('/dashboards/dash-1/revisions', {
      expected_draft_version: 3, note: 'Q4',
    });
    expect(http.post).toHaveBeenCalledWith('/dashboards/dash-1/revisions/rev-2/restore', {
      expected_draft_version: 4,
    });
  });

});
