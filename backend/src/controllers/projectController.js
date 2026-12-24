const crypto = require('node:crypto');
const admin = require('../repositories/adminRepository');
const projectRepo = require('../repositories/projectRepository');
const projectPublications = require('../repositories/projectPublicationRepository');
const { ValidationError, NotFoundError } = require('../errors/AppError');

async function list(req, res) {
  res.json(await projectRepo.findAll(req.user));
}

async function findOne(req, res) {
  const project = await projectRepo.findAccessible(req.params.id, req.user);
  if (!project) throw new NotFoundError('Project not found');
  res.json(project);
}

async function create(req, res) {
  const id = crypto.randomUUID();
  const project = await admin.change(
    req.user, 'project.create', id, '',
    client => projectRepo.create({ id, name: req.body.name, createdBy: req.user.id }, client)
  );
  res.status(201).json(project);
}

async function update(req, res) {
  const project = await admin.change(
    req.user, 'project.update', req.params.id, '',
    async client => {
      const updated = await projectRepo.update(req.params.id, { name: req.body.name }, client);
      if (!updated) throw new NotFoundError('Project not found');
      return updated;
    }
  );
  res.json(project);
}

async function remove(req, res) {
  const removed = await admin.change(
    req.user, 'project.delete', req.params.id, '',
    client => projectRepo.remove(req.params.id, client)
  );
  if (!removed) throw new NotFoundError('Project not found');
  res.json({ success: true });
}

async function listMembers(req, res) {
  if (!await projectRepo.findAccessible(req.params.id, req.user)) {
    throw new NotFoundError('Project not found');
  }
  res.json(await projectRepo.listMembers(req.params.id));
}

async function setMember(req, res) {
  const role = req.body.role;
  const member = await admin.change(
    req.user, 'project.member.set', req.params.id, role,
    async client => {
      if (!await projectRepo.exists(req.params.id, client)) throw new NotFoundError('Project not found');
      const user = await projectRepo.findUserForGrant(req.params.userId, client);
      if (!user) throw new NotFoundError('User not found');
      if (user.role === 'admin') throw new ValidationError('Administrators already manage all projects');
      if (role === 'author' && user.role !== 'editor') {
        throw new ValidationError('Project authors must be installation editors');
      }
      return projectRepo.setMember(req.params.id, req.params.userId, role, req.user.id, client);
    }
  );
  res.json(member);
}

async function removeMember(req, res) {
  const removed = await admin.change(
    req.user, 'project.member.remove', req.params.id, req.params.userId,
    async client => {
      if (!await projectRepo.exists(req.params.id, client)) throw new NotFoundError('Project not found');
      return projectRepo.removeMember(req.params.id, req.params.userId, client);
    }
  );
  if (!removed) throw new NotFoundError('Project member not found');
  res.json({ success: true });
}

async function listSources(req, res) {
  if (!await projectRepo.findAccessible(req.params.id, req.user)) {
    throw new NotFoundError('Project not found');
  }
  res.json(await projectRepo.listSources(req.params.id));
}

async function linkSource(req, res) {
  await admin.change(
    req.user, 'project.source.link', req.params.id, req.params.connectionId,
    async client => {
      if (!await projectRepo.exists(req.params.id, client)) throw new NotFoundError('Project not found');
      await projectRepo.linkSource(req.params.id, req.params.connectionId, req.user.id, client);
    }
  );
  res.status(204).end();
}

async function unlinkSource(req, res) {
  const removed = await admin.change(
    req.user, 'project.source.unlink', req.params.id, req.params.connectionId,
    async client => {
      if (!await projectRepo.exists(req.params.id, client)) throw new NotFoundError('Project not found');
      return projectRepo.unlinkSource(req.params.id, req.params.connectionId, client);
    }
  );
  if (!removed) throw new NotFoundError('Project source not found');
  res.status(204).end();
}

async function grantSource(req, res) {
  const { id, connectionId, userId } = req.params;
  await admin.change(
    req.user, 'project.source.grant', id, `${connectionId}:${userId}`,
    async client => {
      if (!await projectRepo.exists(id, client)) throw new NotFoundError('Project not found');
      if (!await projectRepo.sourceLinked(id, connectionId, client)) {
        throw new NotFoundError('Project source not found');
      }
      const user = await projectRepo.findUserForGrant(userId, client);
      if (!user) throw new NotFoundError('User not found');
      if (user.role === 'editor') {
        if (await projectRepo.membership(id, userId, client) !== 'author') {
          throw new ValidationError('Grant source access to a project author');
        }
      } else if (user.role !== 'admin') {
        throw new ValidationError('Role incompatible with source access');
      }
      await projectRepo.setSourceGrant(id, connectionId, userId, true, req.user.id, client);
    }
  );
  res.status(204).end();
}

async function revokeSource(req, res) {
  const { id, connectionId, userId } = req.params;
  await admin.change(
    req.user, 'project.source.revoke', id, `${connectionId}:${userId}`,
    async client => {
      if (!await projectRepo.exists(id, client)) throw new NotFoundError('Project not found');
      await projectRepo.setSourceGrant(id, connectionId, userId, false, req.user.id, client);
    }
  );
  res.status(204).end();
}

async function listPublications(req, res) {
  if (!await projectRepo.exists(req.params.id)) throw new NotFoundError('Project not found');
  const items = await projectPublications.list(req.params.id);
  res.set('Cache-Control', 'no-store').json({ project_id: req.params.id, items });
}

async function publishDashboard(req, res) {
  const { id: projectId, dashboardId } = req.params;
  const result = await admin.change(
    req.user, 'project.dashboard.publish', dashboardId, projectId,
    async client => {
      if (!await projectRepo.exists(projectId, client)) throw new NotFoundError('Project not found');
      return projectPublications.publish(
        projectId, dashboardId, req.user.id, req.body.dashboard_snapshot, client
      );
    }
  );
  res.json(result);
}

async function withdrawDashboard(req, res) {
  const { id: projectId, dashboardId } = req.params;
  await admin.change(
    req.user, 'project.dashboard.withdraw', dashboardId, projectId,
    async client => {
      if (!await projectRepo.exists(projectId, client)) throw new NotFoundError('Project not found');
      await projectPublications.withdraw(projectId, dashboardId, client);
    }
  );
  res.status(204).end();
}

module.exports = {
  list, findOne, create, update, remove,
  listMembers, setMember, removeMember,
  listSources, linkSource, unlinkSource, grantSource, revokeSource,
  listPublications, publishDashboard, withdrawDashboard,
};
