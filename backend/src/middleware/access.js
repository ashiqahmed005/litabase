const db = require('../db');
const asyncHandler = require('./asyncHandler');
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

const sourceGrant = id => checkGrant(
  'SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2', id, true
);
const queryGrant = (id, { requireOwner = false } = {}) => checkGrant(
  `SELECT 1 FROM queries q JOIN connection_grants g ON g.connection_id=q.connection_id
   JOIN users u ON u.id=g.user_id
   WHERE g.user_id=$1 AND q.id=$2 ${requireOwner ? "AND (q.created_by=$1 OR u.role='admin')" : ''}`, id, true
);
const modelGrant = (id, { requireOwner = false } = {}) => checkGrant(
  `SELECT 1 FROM data_models m JOIN connection_grants g ON g.connection_id=m.connection_id
   JOIN users u ON u.id=g.user_id
   WHERE g.user_id=$1 AND m.id=$2 ${requireOwner ? "AND (m.created_by=$1 OR u.role='admin')" : ''}`, id, true
);
const dashboardOwner = checkGrant(
  `SELECT 1 FROM dashboards WHERE created_by=$1 AND id=$2
   AND NOT EXISTS (SELECT 1 FROM dashboard_grants WHERE dashboard_id=$2)
   AND NOT EXISTS (SELECT 1 FROM schedules WHERE dashboard_id=$2)`, req => req.params.id
);

module.exports = { sourceGrant, queryGrant, modelGrant, dashboardOwner };
