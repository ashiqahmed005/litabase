const {
  dashboardUpdate, dashboardRevisionSave, dashboardRevisionRestore, widgetAdd,
} = require('../../src/validation/schemas');

const revisionId = '00000000-0000-4000-8000-000000000099';

describe('dashboard revision validation', () => {
  it('accepts persisted dashboard filters in updates', () => {
    const { error, value } = dashboardUpdate.validate({
      filters: [{ column: 'region', op: 'eq', values: ['North'] }],
    });
    expect(error).toBeUndefined();
    expect(value.filters).toEqual([{ column: 'region', op: 'eq', values: ['North'] }]);
  });

  it('requires a non-negative expected draft version for saves and restores', () => {
    expect(dashboardRevisionSave.validate({}).error).toBeDefined();
    expect(dashboardRevisionSave.validate({ expected_draft_version: -1 }).error).toBeDefined();
    expect(dashboardRevisionSave.validate({ expected_draft_version: 0 }).error).toBeUndefined();
    expect(dashboardRevisionSave.validate({
      expected_draft_version: 2, note: 'x'.repeat(501),
    }).error).toBeDefined();
    expect(dashboardRevisionRestore.validate({ expected_draft_version: 3 }).error).toBeUndefined();
  });

  it('accepts an exact chart revision reference for adding a widget', () => {
    const { error, value } = widgetAdd.validate({
      chart_revision_id: revisionId,
      position: { size: 'md', order: 1 },
    });
    expect(error).toBeUndefined();
    expect(value).toEqual({
      chart_revision_id: revisionId,
      position: { size: 'md', order: 1 },
    });
  });

  it('rejects mutable chart definition overrides alongside chart_revision_id', () => {
    for (const override of [
      { query_id: revisionId },
      { title: 'Renamed' },
      { chart_type: 'bar' },
      { chart_config: { x_column: 'region' } },
    ]) {
      expect(widgetAdd.validate({ chart_revision_id: revisionId, ...override }).error)
        .toBeDefined();
    }
    expect(widgetAdd.validate({ chart_revision_id: 'not-a-uuid' }).error).toBeDefined();
  });
});
