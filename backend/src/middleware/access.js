const db = require('../db');
const asyncHandler = require('./asyncHandler');
const projectRepo = require('../repositories/projectRepository');
const { ForbiddenError } = require('../errors/AppError');

// Use only after authentication. Lists and saved execution also scope their SQL.
function checkGrant(statement, resourceId, includeAdmin = false) {
  return asyncHandler(async (req, res, next) => {
    if ((includeAdmin && req.user.role === 'admin') || req.user.role === 'editor') {
      const id = resourceId(req);
      if (id && !(await db.query(statement, [req.user.id, id])).rows.length) {
        throw new ForbiddenError();
      }
    }
    next();
  });
}

function connectionAccess(id) {
  return asyncHandler(async (req, _res, next) => {
    const connectionId = id(req);
    const projectId = req.query?.project_id ?? req.body?.project_id;
    if (projectId) {
      await projectRepo.assertCanUseProjectSource(projectId, connectionId, req.user);
      return next();
    }
    if (req.user.role === 'admin' || req.user.role === 'editor') {
      const grant = await db.query(
        'SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2',
        [req.user.id, connectionId]
      );
      if (!grant.rows.length) throw new ForbiddenError();
    }
    next();
  });
}

function resourceGrant(alias, table, column, resourceId, { requireOwner = false } = {}) {
  const owner = requireOwner ? `AND (${alias}.created_by=$1 OR u.role='admin')` : '';
  return checkGrant(
    `SELECT 1 FROM ${table} ${alias} JOIN users u ON u.id=$1
     WHERE ${alias}.id=$2 AND (
       (${alias}.project_id IS NULL AND EXISTS (
         SELECT 1 FROM connection_grants g
         WHERE g.user_id=$1 AND g.connection_id=${alias}.${column}
       ) ${owner})
       OR
       (${alias}.project_id IS NOT NULL AND ${projectRepo.sourceAccessSql(`${alias}.project_id`, `${alias}.${column}`, '$1')} ${owner})
     )`,
    resourceId, true
  );
}

const queryGrant = (id, options) => resourceGrant('q', 'queries', 'connection_id', id, options);
const modelGrant = (id, options) => resourceGrant('m', 'data_models', 'connection_id', id, options);

// Resolves a legacy or project connection grant for create/update requests.
function resourceConnectionAccess(table) {
  return asyncHandler(async (req, _res, next) => {
    const connectionId = req.body?.connection_id;
    if (!connectionId) return next();

    if (!req.params.id) {
      const projectId = req.body.project_id;
      if (projectId) {
        await projectRepo.assertCanCreateInProject(projectId, req.user);
        await projectRepo.assertCanUseProjectSource(projectId, connectionId, req.user);
      } else {
        const grant = await db.query(
          'SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2',
          [req.user.id, connectionId]
        );
        if (!grant.rows.length) throw new ForbiddenError();
      }
      return next();
    }

    const { rows } = await db.query(`SELECT project_id FROM ${table} WHERE id=$1`, [req.params.id]);
    if (!rows.length) return next();
    const projectId = rows[0].project_id;
    if (projectId) {
      if (!await projectRepo.canUseProjectSource(projectId, connectionId, req.user.id)) {
        throw new ForbiddenError();
      }
    } else {
      const grant = await db.query(
        'SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2',
        [req.user.id, connectionId]
      );
      if (!grant.rows.length) throw new ForbiddenError();
    }
    next();
  });
}

const dashboardOwner = checkGrant(
  `SELECT 1 FROM dashboards WHERE created_by=$1 AND id=$2
   AND NOT EXISTS (SELECT 1 FROM dashboard_grants WHERE dashboard_id=$2)
   AND NOT EXISTS (SELECT 1 FROM schedules WHERE dashboard_id=$2)`, req => req.params.id
);

module.exports = {
  connectionAccess, queryGrant, modelGrant, dashboardOwner,
  queryConnectionAccess: resourceConnectionAccess('queries'),
  modelConnectionAccess: resourceConnectionAccess('data_models'),
};
