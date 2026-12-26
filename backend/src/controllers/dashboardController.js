const dashRepo = require('../repositories/dashboardRepository');
const revisionRepo = require('../repositories/dashboardRevisionRepository');
const projectRepo = require('../repositories/projectRepository');
const { ValidationError, NotFoundError } = require('../errors/AppError');
const { CHART_NUMBER_FORMATS } = require('../validation/schemas');

function validateWidgetDefinition(widget) {
  const chartType = widget.chart_type || 'table';
  const config = widget.chart_config && typeof widget.chart_config === 'object'
    ? widget.chart_config
    : {};

  if (chartType === 'text') {
    if (widget.query_id) throw new ValidationError('Text cards cannot use a saved query');
    const content = typeof config.content === 'string' ? config.content.trim() : '';
    if (!content) throw new ValidationError('Text card content is required');
    if (content.length > 10_000) throw new ValidationError('Text card content is too long');
    return;
  }

  if (!widget.query_id) throw new ValidationError('query_id is required');
  if (config.unit != null && (typeof config.unit !== 'string' || config.unit.trim().length > 16)) {
    throw new ValidationError('unit must be 16 characters or fewer');
  }
  if (config.number_format != null && !CHART_NUMBER_FORMATS.includes(config.number_format)) {
    throw new ValidationError(`number_format must be one of ${CHART_NUMBER_FORMATS.join(', ')}`);
  }
  if (config.currency_code != null
    && (typeof config.currency_code !== 'string' || !/^[A-Za-z]{3}$/.test(config.currency_code.trim()))) {
    throw new ValidationError('currency_code must be a 3-letter ISO 4217 code');
  }
  if (chartType === 'metric') {
    const column = typeof config.y_column === 'string' ? config.y_column.trim() : '';
    if (!column) throw new ValidationError('y_column is required for metric cards');
    if (column.length > 200) throw new ValidationError('y_column is too long');
  }
}

async function list(req, res) {
  const { project_id: projectId, scope } = req.query || {};
  res.json(await dashRepo.findAll(req.user, { projectId, legacy: scope === 'legacy' }));
}

async function findOne(req, res) {
  const dashboard = await dashRepo.findWithWidgets(req.params.id, req.user);
  if (!dashboard) throw new NotFoundError('Dashboard not found');
  res.json(dashboard);
}

async function create(req, res) {
  const { name, description, project_id } = req.body;
  if (!name) throw new ValidationError('name is required');
  if (project_id) await projectRepo.assertCanCreateInProject(project_id, req.user);

  const dashboard = await dashRepo.create({
    name, description, createdBy: req.user.id, ...(project_id ? { projectId: project_id } : {}),
  });
  res.status(201).json(dashboard);
}

async function update(req, res) {
  const { name, description, layout, filters } = req.body;
  const dashboard = await dashRepo.editDashboard(req.params.id, req.user,
    client => dashRepo.update(req.params.id, { name, description, layout, filters }, client));
  if (!dashboard) throw new NotFoundError('Dashboard not found');
  res.json(dashboard);
}

async function remove(req, res) {
  const existing = await dashRepo.findById(req.params.id);
  if (!existing) throw new NotFoundError('Dashboard not found');
  await dashRepo.editDashboard(req.params.id, req.user, client => dashRepo.remove(req.params.id, client));
  res.json({ success: true });
}

async function addWidget(req, res) {
  if (req.body.chart_revision_id) {
    const widget = await dashRepo.editDashboard(req.params.id, req.user, async client => {
      const chart = await revisionRepo.resolveChartRevisionForWidget(
        req.params.id, req.body.chart_revision_id, req.user, client
      );
      return dashRepo.addWidget(req.params.id, {
        query_id: chart.query_id,
        revision_id: chart.query_revision_id,
        chart_id: chart.chart_id,
        chart_revision_id: chart.chart_revision_id,
        title: chart.title,
        chart_type: chart.chart_type,
        chart_config: chart.chart_config,
        position: req.body.position,
      }, client);
    });
    res.status(201).json(widget);
    return;
  }
  validateWidgetDefinition(req.body);
  const widget = await dashRepo.editDashboard(req.params.id, req.user, async client => {
    if (req.body.query_id) {
      await dashRepo.assertWidgetQuery(req.params.id, req.body.query_id, req.user, client);
    }
    return dashRepo.addWidget(req.params.id, req.body, client);
  });
  res.status(201).json(widget);
}

async function updateWidget(req, res) {
  const allowed = ['query_id', 'title', 'chart_type', 'chart_config', 'position'];
  const data = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(req.body, key)) data[key] = req.body[key];
  }
  if (Object.keys(data).length === 0) {
    throw new ValidationError('At least one widget field is required');
  }

  const widget = await dashRepo.editDashboard(req.params.id, req.user, async client => {
    const current = await dashRepo.findWidget(req.params.id, req.params.widgetId, client);
    if (!current) return null;
    const chartType = data.chart_type ?? current.chart_type ?? 'table';
    const hasConfig = Object.prototype.hasOwnProperty.call(data, 'chart_config');
    if (!hasConfig && chartType !== 'text' && current.chart_type === 'text') {
      data.chart_config = {};
    }
    const config = hasConfig
      ? data.chart_config
      : (chartType === 'text'
        ? (current.chart_type === 'text' ? current.chart_config : null)
        : (current.chart_type === 'text' ? {} : current.chart_config));
    const merged = {
      chart_type: chartType,
      query_id: Object.prototype.hasOwnProperty.call(data, 'query_id')
        ? data.query_id
        : (chartType === 'text' ? null : current.query_id),
      chart_config: config,
    };
    validateWidgetDefinition(merged);
    if (Object.prototype.hasOwnProperty.call(data, 'query_id') && data.query_id) {
      await dashRepo.assertWidgetQuery(req.params.id, data.query_id, req.user, client);
    }
    return dashRepo.updateWidget(req.params.id, req.params.widgetId, data, client);
  });
  if (!widget) throw new NotFoundError('Widget not found');
  res.json(widget);
}

async function reorderWidgets(req, res) {
  await dashRepo.editDashboard(req.params.id, req.user,
    client => dashRepo.reorderWidgets(req.params.id, req.body.widgets, client));
  res.json({ success: true });
}

async function removeWidget(req, res) {
  await dashRepo.editDashboard(req.params.id, req.user,
    client => dashRepo.removeWidget(req.params.id, req.params.widgetId, client));
  res.json({ success: true });
}

module.exports = {
  list, findOne, create, update, remove, addWidget, updateWidget, reorderWidgets, removeWidget,
};
