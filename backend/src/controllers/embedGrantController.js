const crypto = require('node:crypto');
const admin = require('../repositories/adminRepository');
const grants = require('../repositories/embedGrantRepository');
const embedConfig = require('../config/embed');
const dashboards = require('../repositories/dashboardRepository');
const { NotFoundError } = require('../errors/AppError');

async function list(req, res) {
  const dashboard = await dashboards.findById(req.params.id);
  if (!dashboard || dashboard.project_id) throw new NotFoundError('Dashboard not found');
  const rows = await grants.listForDashboard(req.params.id);
  res.set('Cache-Control', 'no-store').json(rows);
}

async function create(req, res) {
  const dashboard = await dashboards.findById(req.params.id);
  if (!dashboard || dashboard.project_id) throw new NotFoundError('Dashboard not found');
  const parentOrigin = embedConfig.normalizeAllowedOrigin(req.body.parent_origin);
  const ttl = embedConfig.validateTtl(req.body.expires_in_seconds);
  const id = crypto.randomUUID();
  const expiresAt = new Date((Math.floor(Date.now() / 1000) + ttl) * 1000);
  const token = embedConfig.issueToken({ id, dashboardId: req.params.id, expiresAt });
  const row = await admin.change(
    req.user,
    'dashboard.embed.create',
    id,
    `dashboard:${req.params.id};origin:${parentOrigin};expires_at:${expiresAt.toISOString()}`,
    client => grants.create(client, {
      id,
      dashboardId: req.params.id,
      parentOrigin,
      createdBy: req.user.id,
      expiresAt,
    })
  );
  if (!row) throw new NotFoundError('Dashboard not found');
  res.status(201).set('Cache-Control', 'no-store').json({ ...row, token });
}

async function revoke(req, res) {
  await admin.change(
    req.user,
    'dashboard.embed.revoke',
    req.params.grantId,
    `dashboard:${req.params.id}`,
    async client => {
      const row = await grants.revoke(client, req.params.id, req.params.grantId);
      if (!row) throw new NotFoundError('Embed grant not found');
      return row;
    }
  );
  res.status(204).end();
}

module.exports = { create, list, revoke };
