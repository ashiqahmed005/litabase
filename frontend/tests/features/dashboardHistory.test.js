import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  owns: vi.fn(),
  listRevisions: vi.fn(),
  getRevision: vi.fn(),
  saveRevision: vi.fn(),
  restoreRevision: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../js/services/dashboard.service.js', () => ({ DashboardService: {
  listRevisions: mocks.listRevisions,
  getRevision: mocks.getRevision,
  saveRevision: mocks.saveRevision,
  restoreRevision: mocks.restoreRevision,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: {
  open: mocks.open, close: mocks.close, owns: mocks.owns,
} }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: {
  info: mocks.toastInfo, success: mocks.toastSuccess, error: mocks.toastError,
} }));

import { DashboardHistoryFeature } from '../../js/features/dashboardHistory.js';

const revision1 = {
  id: 'rev-1', dashboard_id: 'd1', revision: 1, title: 'Old page',
  description: '', note: null, created_by: 'u1', created_by_name: 'Ada',
  created_at: '2026-12-20T10:00:00.000Z', placement_count: 1,
};
const revision2 = {
  ...revision1, id: 'rev-2', revision: 2, title: 'Current page',
  description: 'Q4 snapshot', note: 'Q4 review', placement_count: 2,
};

function previewFor(revision, placements = []) {
  return { ...revision, placements };
}

function mockListAndPreview({
  revisions = [revision2, revision1],
  draftVersion = 5,
  previews = {},
} = {}) {
  mocks.listRevisions.mockResolvedValue({ draft_version: draftVersion, revisions });
  mocks.getRevision.mockImplementation(async (_dashboardId, revisionId) => {
    if (Object.prototype.hasOwnProperty.call(previews, revisionId)) {
      return previews[revisionId];
    }
    const revision = revisions.find(item => item.id === revisionId);
    return { ...revision, placements: [] };
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  let mounted = null;
  for (const key of Object.keys(mocks)) mocks[key].mockReset();
  mocks.open.mockImplementation((_title, content) => {
    mounted = content;
    document.body.appendChild(content);
  });
  mocks.owns.mockImplementation(element => mounted === element && element.isConnected);
  mocks.close.mockImplementation(() => {
    mounted?.remove();
    mounted = null;
  });
  mocks.saveRevision.mockResolvedValue({ id: 'rev-3', revision: 3 });
  mocks.restoreRevision.mockResolvedValue({
    before_restore_revision: 4, revision: 2, draft_version: 6,
  });
});

describe('DashboardHistoryFeature', () => {
  it('loads versions and previews saved settings without rendering HTML or running queries', async () => {
    mockListAndPreview({
      previews: {
        'rev-2': previewFor(revision2, [
          {
            kind: 'chart', chart_id: 'chart-1', chart_revision_id: 'chart-rev-7',
            chart_revision: 7, query_id: 'query-1', query_revision_id: 'qrev-1',
            title: 'Revenue', chart_type: 'bar',
            chart_config: {
              x_column: 'region', y_column: 'revenue', unit: 'USD',
              x_label: 'Region', number_format: 'compact',
            },
            position: { order: 0 },
          },
          {
            kind: 'text', title: 'Note', chart_type: 'text',
            chart_config: { content: '<img src=x onerror=alert(1)>' },
            position: { order: 1 },
          },
        ]),
      },
    });

    await DashboardHistoryFeature.open('d1');

    expect(mocks.open).toHaveBeenCalledWith('Page history', expect.any(HTMLElement), { wide: true });
    expect(mocks.listRevisions).toHaveBeenCalledWith('d1');
    expect(mocks.getRevision).toHaveBeenCalledWith('d1', 'rev-2');
    expect(document.getElementById('history-list').textContent).toContain('Version 2');
    expect(document.getElementById('history-list').textContent).toContain('Version 1');
    expect(document.querySelector('[data-revision-id="rev-2"]').getAttribute('aria-current')).toBe('true');

    const preview = document.getElementById('history-preview');
    expect(preview.textContent).toContain('Current page');
    expect(preview.textContent).toContain('Chart v7');
    expect(preview.textContent).toContain('X: region');
    expect(preview.textContent).toContain('does not run queries');
    const textPlacement = preview.querySelector('.history-placement-text');
    expect(textPlacement.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(preview.querySelector('img')).toBeNull();
  });

  it('saves the current draft with an optional trimmed note', async () => {
    mockListAndPreview();
    await DashboardHistoryFeature.open('d1');

    document.getElementById('history-note').value = '  Q4 review  ';
    document.getElementById('history-save-btn').click();

    await vi.waitFor(() => expect(mocks.saveRevision).toHaveBeenCalledWith('d1', {
      expected_draft_version: 5,
      note: 'Q4 review',
    }));
    await vi.waitFor(() => expect(document.getElementById('history-status').textContent)
      .toBe('Version 3 saved.'));
  });

  it('sends a null note when saving without a note', async () => {
    mockListAndPreview();
    await DashboardHistoryFeature.open('d1');

    document.getElementById('history-save-btn').click();
    await vi.waitFor(() => expect(mocks.saveRevision).toHaveBeenCalledWith('d1', {
      expected_draft_version: 5,
      note: null,
    }));
  });

  it('requires inline confirmation before restoring and reloads the dashboard afterward', async () => {
    mockListAndPreview({ previews: { 'rev-2': previewFor(revision2) } });
    const onChanged = vi.fn().mockResolvedValue();
    await DashboardHistoryFeature.open('d1', { onChanged });

    document.querySelector('[data-history-action="restore"]').click();
    expect(mocks.restoreRevision).not.toHaveBeenCalled();
    expect(document.getElementById('history-preview').textContent)
      .toContain('Restore version 2 into the current draft?');

    document.querySelector('[data-history-action="cancel-restore"]').click();
    expect(document.querySelector('[data-history-action="restore"]')).toBeTruthy();
    document.querySelector('[data-history-action="restore"]').click();
    document.querySelector('[data-history-action="confirm-restore"]').click();

    await vi.waitFor(() => expect(mocks.restoreRevision).toHaveBeenCalledWith(
      'd1', 'rev-2', { expected_draft_version: 5 },
    ));
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocks.close).toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith('Saved version 4 before restoring.');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Restored version 2.');
  });

  it('explains a version conflict and refreshes versions for retry', async () => {
    mockListAndPreview();
    mocks.saveRevision.mockRejectedValueOnce({
      status: 409,
      message: 'Dashboard changed since it was last loaded. Refresh before saving a version.',
    });
    await DashboardHistoryFeature.open('d1');

    document.getElementById('history-save-btn').click();
    await vi.waitFor(() => expect(document.getElementById('history-error').textContent)
      .toContain('Dashboard changed since it was last loaded'));
    const refresh = [...document.querySelectorAll('#history-error button')]
      .find(button => button.textContent === 'Refresh versions');
    expect(refresh).toBeTruthy();
    expect(mocks.listRevisions).toHaveBeenCalledTimes(1);

    refresh.click();
    await vi.waitFor(() => expect(mocks.listRevisions).toHaveBeenCalledTimes(2));
  });

  it('shows an empty state and still allows saving the first version', async () => {
    mockListAndPreview({ revisions: [] });
    await DashboardHistoryFeature.open('d1');

    expect(document.getElementById('history-list').textContent)
      .toContain('No saved versions yet.');
    expect(document.getElementById('history-preview').textContent)
      .toContain('Saved versions appear here to preview.');
    expect(document.getElementById('history-save-btn').disabled).toBe(false);
  });

  it('recovers from a history list failure', async () => {
    mocks.listRevisions
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ draft_version: 5, revisions: [revision1] });
    mocks.getRevision.mockResolvedValue(previewFor(revision1));

    await DashboardHistoryFeature.open('d1');
    expect(document.getElementById('history-list').textContent)
      .toContain('Could not load version history. Try again.');
    const tryAgain = [...document.querySelectorAll('#history-list button')]
      .find(button => button.textContent === 'Try again');
    tryAgain.click();

    await vi.waitFor(() => expect(document.getElementById('history-list').textContent)
      .toContain('Version 1'));
    expect(mocks.getRevision).toHaveBeenCalledWith('d1', 'rev-1');
  });

  it('recovers from a preview failure on the selected version', async () => {
    mockListAndPreview();
    mocks.getRevision
      .mockRejectedValueOnce({ status: 403 })
      .mockResolvedValueOnce(previewFor(revision2));
    await DashboardHistoryFeature.open('d1');

    expect(document.getElementById('history-preview').textContent)
      .toContain('This version is unavailable or its source access was revoked.');
    document.querySelector('[data-preview-retry]').click();

    await vi.waitFor(() => expect(document.getElementById('history-preview').textContent)
      .toContain('Current page'));
  });

  it('ignores a late preview response after a newer version is selected', async () => {
    let resolveOldPreview;
    mockListAndPreview({
      previews: { 'rev-2': previewFor(revision2, []) },
    });
    mocks.getRevision
      .mockResolvedValueOnce(previewFor(revision2, []))
      .mockImplementationOnce(() => new Promise(resolve => { resolveOldPreview = resolve; }))
      .mockResolvedValueOnce(previewFor(revision2, [{
        kind: 'text', title: 'Latest note', chart_type: 'text',
        chart_config: { content: 'Current preview' }, position: { order: 0 },
      }]));
    await DashboardHistoryFeature.open('d1');

    document.querySelector('[data-revision-id="rev-1"]').click();
    await vi.waitFor(() => expect(resolveOldPreview).toBeTypeOf('function'));
    document.querySelector('[data-revision-id="rev-2"]').click();
    await vi.waitFor(() => expect(document.getElementById('history-preview').textContent)
      .toContain('Current preview'));

    resolveOldPreview(previewFor(revision1, [{
      kind: 'text', title: 'Old note', chart_type: 'text',
      chart_config: { content: 'Stale preview' }, position: { order: 0 },
    }]));
    await new Promise(resolve => setTimeout(resolve, 0));
    const preview = document.getElementById('history-preview').textContent;
    expect(preview).toContain('Current preview');
    expect(preview).not.toContain('Stale preview');
  });
});
