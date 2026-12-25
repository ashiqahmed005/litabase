const crypto = require('node:crypto');
const agentRepo = require('../repositories/agentRepository');
const projectRepo = require('../repositories/projectRepository');
const agentTools = require('../services/agentTools');
const { recordAgentEvent } = require('../services/agentAudit');
const { ValidationError, NotFoundError, ConflictError } = require('../errors/AppError');

const TTL_SECONDS = Object.freeze([3600, 86400, 604800, 2592000]);

function publicGrant(grant) {
  if (!grant) return grant;
  const { token_hash: _tokenHash, ...safe } = grant;
  return safe;
}

async function audited(req, action, target, operation) {
  const started = Date.now();
  let result;
  let outcome = 'success';
  try {
    result = await operation();
    return result;
  } catch (error) {
    outcome = 'failure';
    throw error;
  } finally {
    const targetId = typeof target === 'function'
      ? target(result)
      : target;
    await recordAgentEvent(req.user.id, action, targetId || 'agent',
      { outcome, duration_ms: Date.now() - started });
  }
}

async function catalog(_req, res) {
  res.json({
    endpoint: '/api/mcp',
    transport: 'http-json-rpc',
    bearer_format: 'Bearer lba_…',
    tools: agentTools.catalog(),
  });
}

async function list(req, res) {
  const grants = await agentRepo.listForUser(req.user.id);
  res.json({ grants: grants.map(publicGrant) });
}

async function create(req, res) {
  const { name, project_id: projectId } = req.body;
  const tools = agentTools.validateToolList(req.body.tools);
  const project = await projectRepo.findAccessible(projectId, req.user);
  if (!project) throw new NotFoundError('Project not found');
  const grant = await audited(req, 'agent.grant.create', created => created?.id, () =>
    agentRepo.create({ name, userId: req.user.id, projectId, tools }));
  res.status(201).json(publicGrant(grant));
}

async function enable(req, res) {
  const ttlSeconds = req.body.ttl_seconds;
  if (!TTL_SECONDS.includes(ttlSeconds)) throw new ValidationError('Invalid token lifetime');
  const generated = await audited(req, 'agent.grant.enable', req.params.id, async () => {
    const existing = await agentRepo.findByIdForUser(req.params.id, req.user.id);
    if (!existing) throw new NotFoundError('Agent grant not found');
    if (existing.status === 'revoked') {
      throw new ConflictError('Disconnected agents cannot be reconnected. Create a new grant.');
    }
    const project = await projectRepo.findAccessible(existing.project_id, req.user);
    if (!project) throw new NotFoundError('Project not found');
    const token = `lba_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const updated = await agentRepo.enable(existing.id, req.user.id, {
      tokenHash,
      tokenPrefix: token.slice(0, 12),
      ttlSeconds,
    });
    if (!updated) throw new ConflictError('Agent grant could not be connected');
    return { grant: updated, token };
  });
  res.json({
    grant: publicGrant(generated.grant),
    token: generated.token,
    endpoint: '/api/mcp',
  });
}

async function remove(req, res) {
  await audited(req, 'agent.grant.revoke', req.params.id, async () => {
    const existing = await agentRepo.findByIdForUser(req.params.id, req.user.id);
    if (!existing) throw new NotFoundError('Agent grant not found');
    const revoked = await agentRepo.revoke(existing.id, req.user.id);
    if (!revoked) throw new NotFoundError('Agent grant not found');
  });
  res.json({ success: true });
}

module.exports = { catalog, list, create, enable, remove };
