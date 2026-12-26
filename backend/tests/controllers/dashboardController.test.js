jest.mock('../../src/repositories/dashboardRepository');
jest.mock('../../src/repositories/dashboardRevisionRepository');

const dashRepo = require('../../src/repositories/dashboardRepository');
const revisionRepo = require('../../src/repositories/dashboardRevisionRepository');
const ctrl     = require('../../src/controllers/dashboardController');
const { ValidationError, NotFoundError } = require('../../src/errors/AppError');

beforeEach(() => {
  jest.clearAllMocks();
  dashRepo.editDashboard.mockImplementation((_id, _user, write) => write());
});

function makeRes() {
  const res = { json: jest.fn(), status: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

const dash   = { id: 'd1', name: 'Sales', description: null };
const widget = { id: 'w1', title: 'Revenue', chart_type: 'bar' };
const queryWidget = { ...widget, query_id: 'q1', chart_config: { x_column: 'region', y_column: 'revenue' } };
const user   = { id: 'u1', role: 'editor' };

describe('list()', () => {
  it('returns all dashboards', async () => {
    dashRepo.findAll.mockResolvedValue([dash]);
    const res = makeRes();
    await ctrl.list({}, res);
    expect(res.json).toHaveBeenCalledWith([dash]);
  });
});

describe('findOne()', () => {
  it('throws NotFoundError for an unknown id', async () => {
    dashRepo.findWithWidgets.mockResolvedValue(null);
    await expect(ctrl.findOne({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns the dashboard with widgets', async () => {
    dashRepo.findWithWidgets.mockResolvedValue({ ...dash, widgets: [widget] });
    const res = makeRes();
    await ctrl.findOne({ params: { id: 'd1' } }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ widgets: [widget] }));
  });
});

describe('create()', () => {
  it('throws ValidationError when name is missing', async () => {
    await expect(ctrl.create({ body: {}, user }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('creates and returns 201 with the dashboard', async () => {
    dashRepo.create.mockResolvedValue(dash);
    const res = makeRes();
    await ctrl.create({ body: { name: 'Sales' }, user }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(dash);
  });

  it('passes the creator id from req.user', async () => {
    dashRepo.create.mockResolvedValue(dash);
    await ctrl.create({ body: { name: 'Sales' }, user }, makeRes());
    expect(dashRepo.create).toHaveBeenCalledWith(expect.objectContaining({ createdBy: 'u1' }));
  });
});

describe('update()', () => {
  it('throws NotFoundError when dashboard does not exist', async () => {
    dashRepo.update.mockResolvedValue(null);
    await expect(ctrl.update({ params: { id: 'nope' }, body: { name: 'X' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('updates and returns the dashboard', async () => {
    dashRepo.update.mockResolvedValue({ ...dash, name: 'Updated' });
    const res = makeRes();
    await ctrl.update({ params: { id: 'd1' }, body: { name: 'Updated' } }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ name: 'Updated' }));
  });

  it('passes persisted dashboard filters to the repository', async () => {
    const filters = [{ column: 'region', op: 'eq', values: ['North'] }];
    dashRepo.update.mockResolvedValue({ ...dash, filters });
    const res = makeRes();
    await ctrl.update({ params: { id: 'd1' }, body: { filters } }, res);
    expect(dashRepo.update).toHaveBeenCalledWith(
      'd1', { name: undefined, description: undefined, layout: undefined, filters }, undefined
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ filters }));
  });
});

describe('remove()', () => {
  it('throws NotFoundError for an unknown id', async () => {
    dashRepo.findById.mockResolvedValue(null);
    await expect(ctrl.remove({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('deletes and returns success', async () => {
    dashRepo.findById.mockResolvedValue(dash);
    dashRepo.remove.mockResolvedValue(undefined);
    const res = makeRes();
    await ctrl.remove({ params: { id: 'd1' } }, res);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('addWidget()', () => {
  it('throws ValidationError when query_id is missing for a query widget', async () => {
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {} }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a text card that references a saved query', async () => {
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      query_id: 'q1', chart_type: 'text', chart_config: { content: 'Note' },
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects blank text card content and metrics without a field', async () => {
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      chart_type: 'text', chart_config: { content: '   ' },
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      query_id: 'q1', chart_type: 'metric', chart_config: {},
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects invalid chart unit and number format settings', async () => {
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      query_id: 'q1', chart_type: 'bar',
      chart_config: { x_column: 'month', y_column: 'total', unit: 'x'.repeat(17) },
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      query_id: 'q1', chart_type: 'line',
      chart_config: { x_column: 'month', y_column: 'total', number_format: 'scientific' },
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    await expect(ctrl.addWidget({ params: { id: 'd1' }, body: {
      query_id: 'q1', chart_type: 'bar',
      chart_config: {
        x_column: 'month', y_column: 'total', number_format: 'currency', currency_code: 'EURO',
      },
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
  });

  it('accepts all documented number formats and currency codes on widgets', async () => {
    dashRepo.addWidget.mockResolvedValue(widget);
    for (const chartType of ['bar', 'metric']) {
      for (const numberFormat of ['number', 'compact', 'currency', 'currency_compact', 'percent', 'date']) {
        await ctrl.addWidget({ params: { id: 'd1' }, body: {
          query_id: 'q1',
          chart_type: chartType,
          chart_config: {
            x_column: 'month', y_column: 'total',
            number_format: numberFormat, currency_code: 'EUR',
          },
        } }, makeRes());
      }
    }
    expect(dashRepo.addWidget).toHaveBeenCalledTimes(12);
  });

  it('adds a text card without a saved query and returns 201', async () => {
    const text = { id: 'w-text', chart_type: 'text', query_id: null, chart_config: { content: 'Note' } };
    dashRepo.addWidget.mockResolvedValue(text);
    const res = makeRes();
    const body = { chart_type: 'text', chart_config: { content: 'Note' }, title: null };
    await ctrl.addWidget({ params: { id: 'd1' }, body }, res);
    expect(dashRepo.addWidget).toHaveBeenCalledWith('d1', body, undefined);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(text);
  });

  it('adds a query widget and returns 201', async () => {
    dashRepo.addWidget.mockResolvedValue(widget);
    const res = makeRes();
    await ctrl.addWidget({ params: { id: 'd1' }, body: { query_id: 'q1' } }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(widget);
  });

  it('adds a widget from an exact reusable chart revision without accepting overrides', async () => {
    const chart = {
      chart_revision_id: 'cr1', chart_id: 'ch1', query_id: 'q1',
      query_revision_id: 'qr1', title: 'Revenue', chart_type: 'bar',
      chart_config: { x_column: 'region' },
    };
    revisionRepo.resolveChartRevisionForWidget.mockResolvedValue(chart);
    dashRepo.addWidget.mockResolvedValue({ ...widget, chart_revision_id: 'cr1' });
    const res = makeRes();
    await ctrl.addWidget({
      params: { id: 'd1' },
      user,
      body: { chart_revision_id: 'cr1', position: { order: 2 } },
    }, res);

    expect(revisionRepo.resolveChartRevisionForWidget).toHaveBeenCalledWith('d1', 'cr1', user, undefined);
    expect(dashRepo.addWidget).toHaveBeenCalledWith('d1', {
      query_id: 'q1',
      revision_id: 'qr1',
      chart_id: 'ch1',
      chart_revision_id: 'cr1',
      title: 'Revenue',
      chart_type: 'bar',
      chart_config: { x_column: 'region' },
      position: { order: 2 },
    }, undefined);
    expect(res.status).toHaveBeenCalledWith(201);
  });
});

describe('updateWidget()', () => {
  it('throws ValidationError when no editable fields are provided', async () => {
    await expect(ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: {} }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('throws NotFoundError when widget is not found', async () => {
    dashRepo.findWidget.mockResolvedValue(null);
    await expect(ctrl.updateWidget({ params: { id: 'd1', widgetId: 'nope' }, body: { title: 'X' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('validates the merged widget before a partial update', async () => {
    dashRepo.findWidget.mockResolvedValue(queryWidget);
    await expect(ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: {
      chart_type: 'metric', chart_config: {},
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(dashRepo.updateWidget).not.toHaveBeenCalled();
  });

  it('requires a query when switching a text card back to a query widget', async () => {
    dashRepo.findWidget.mockResolvedValue({
      ...queryWidget, chart_type: 'text', query_id: null, chart_config: { content: 'Old note' },
    });
    await expect(ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: {
      chart_type: 'bar',
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(dashRepo.updateWidget).not.toHaveBeenCalled();
  });

  it('clears stale text content when switching a text card to a chart', async () => {
    const current = { ...queryWidget, chart_type: 'text', query_id: null, chart_config: { content: 'Old note' } };
    const updated = { ...current, chart_type: 'bar', query_id: 'q1', chart_config: {} };
    dashRepo.findWidget.mockResolvedValue(current);
    dashRepo.updateWidget.mockResolvedValue(updated);
    const res = makeRes();
    await ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: {
      chart_type: 'bar', query_id: 'q1',
    } }, res);
    expect(dashRepo.updateWidget).toHaveBeenCalledWith('d1', 'w1', {
      chart_type: 'bar', query_id: 'q1', chart_config: {},
    }, undefined);
    expect(res.json).toHaveBeenCalledWith(updated);
  });

  it('requires text content when switching a chart to a text card', async () => {
    dashRepo.findWidget.mockResolvedValue(queryWidget);
    await expect(ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: {
      chart_type: 'text',
    } }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(dashRepo.updateWidget).not.toHaveBeenCalled();
  });

  it('updates and returns the widget', async () => {
    const updated = { ...widget, title: 'New' };
    dashRepo.findWidget.mockResolvedValue(queryWidget);
    dashRepo.updateWidget.mockResolvedValue(updated);
    const res = makeRes();
    await ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body: { title: 'New' } }, res);
    expect(dashRepo.findWidget).toHaveBeenCalledWith('d1', 'w1', undefined);
    expect(dashRepo.updateWidget).toHaveBeenCalledWith('d1', 'w1', { title: 'New' }, undefined);
    expect(res.json).toHaveBeenCalledWith(updated);
  });

  it('updates a text card without requiring a query and can replace its content', async () => {
    const current = { ...queryWidget, chart_type: 'text', query_id: null, chart_config: { content: 'Old' } };
    const updated = { ...current, chart_config: { content: 'New note' } };
    dashRepo.findWidget.mockResolvedValue(current);
    dashRepo.updateWidget.mockResolvedValue(updated);
    const res = makeRes();
    const body = { chart_config: { content: 'New note' } };
    await ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body }, res);
    expect(dashRepo.updateWidget).toHaveBeenCalledWith('d1', 'w1', body, undefined);
    expect(res.json).toHaveBeenCalledWith(updated);
  });

  it('can switch a query widget to a text card and drops its query reference', async () => {
    const updated = { ...queryWidget, chart_type: 'text', query_id: null, chart_config: { content: 'Note' } };
    dashRepo.findWidget.mockResolvedValue(queryWidget);
    dashRepo.updateWidget.mockResolvedValue(updated);
    const body = { chart_type: 'text', chart_config: { content: 'Note' } };
    await ctrl.updateWidget({ params: { id: 'd1', widgetId: 'w1' }, body }, makeRes());
    expect(dashRepo.updateWidget).toHaveBeenCalledWith('d1', 'w1', body, undefined);
  });
});

describe('reorderWidgets()', () => {
  it('persists the full ordered widget list in one dashboard transaction', async () => {
    const widgets = [
      { id: 'w1', position: { order: 1 } },
      { id: 'w2', position: { order: 0 } },
    ];
    dashRepo.reorderWidgets.mockResolvedValue(undefined);
    const res = makeRes();
    await ctrl.reorderWidgets({ params: { id: 'd1' }, body: { widgets }, user }, res);
    expect(dashRepo.editDashboard).toHaveBeenCalledWith('d1', user, expect.any(Function));
    expect(dashRepo.reorderWidgets).toHaveBeenCalledWith('d1', widgets, undefined);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('removeWidget()', () => {
  it('removes and returns success', async () => {
    dashRepo.removeWidget.mockResolvedValue(undefined);
    const res = makeRes();
    await ctrl.removeWidget({ params: { id: 'd1', widgetId: 'w1' } }, res);
    expect(dashRepo.removeWidget).toHaveBeenCalledWith('d1', 'w1', undefined);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});
