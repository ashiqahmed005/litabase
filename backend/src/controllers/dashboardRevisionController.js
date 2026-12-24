const dashRepo = require('../repositories/dashboardRepository');
const revisionRepo = require('../repositories/dashboardRevisionRepository');

async function list(req, res) {
  res.json(await revisionRepo.listRevisions(req.params.id, req.user));
}

async function charts(req, res) {
  res.json(await revisionRepo.listReusableCharts(req.params.id, req.user));
}

async function preview(req, res) {
  res.json(await revisionRepo.previewRevision(req.params.id, req.params.revisionId, req.user));
}

async function save(req, res) {
  const saved = await dashRepo.editDashboard(
    req.params.id, req.user,
    client => revisionRepo.saveRevision(req.params.id, req.body, req.user, client)
  );
  res.status(201).json(saved);
}

async function restore(req, res) {
  const restored = await dashRepo.editDashboard(
    req.params.id, req.user,
    client => revisionRepo.restoreRevision(
      req.params.id, req.params.revisionId, req.body, req.user, client
    )
  );
  res.json(restored);
}

module.exports = { list, charts, preview, save, restore };
