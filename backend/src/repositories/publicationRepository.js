const db = require('../db');
const projectRepo = require('./projectRepository');
const projectPublications = require('./projectPublicationRepository');
const { ForbiddenError } = require('../errors/AppError');

async function history(dashboard, widget, userId) {
  const projectSource = projectRepo.sourceAccessSql('d.project_id', 'r.connection_id', '$3');
  const { rows } = await db.query(
    `SELECT r.id,r.revision,r.name,r.sql_text,r.created_at,c.name AS source,
       r.id=w.revision_id AS published
     FROM widgets w JOIN dashboards d ON d.id=w.dashboard_id
     JOIN query_revisions r ON r.query_id=w.query_id
     JOIN connections c ON c.id=r.connection_id
     WHERE w.dashboard_id=$1 AND w.id=$2
       AND (
         (d.project_id IS NULL AND EXISTS (
           SELECT 1 FROM connection_grants g WHERE g.connection_id=c.id AND g.user_id=$3
         ))
         OR (d.project_id IS NOT NULL AND ${projectSource})
       )
     ORDER BY r.revision DESC`, [dashboard, widget, userId]);
  return rows;
}

async function publish(dashboard, widget, revision, expected, client, userId) {
  const locked = await client.query(
    'SELECT id, project_id FROM dashboards WHERE id=$1 FOR UPDATE',
    [dashboard]
  );
  const lockedDashboard = locked.rows?.[0];
  if (lockedDashboard?.project_id) {
    const shared = await client.query(
      `SELECT 1 FROM project_dashboard_publications WHERE dashboard_id=$1
       UNION ALL SELECT 1 FROM dashboard_grants WHERE dashboard_id=$1
       UNION ALL SELECT 1 FROM schedules WHERE dashboard_id=$1
       UNION ALL SELECT 1 FROM delivery_grants WHERE dashboard_id=$1
       UNION ALL SELECT 1 FROM dashboard_embed_grants
         WHERE dashboard_id=$1 AND revoked_at IS NULL AND expires_at>NOW()
       LIMIT 1`,
      [dashboard]
    );
    if (shared.rows?.length) {
      throw new ForbiddenError('Withdraw dashboard shares before changing this publication history.');
    }
    const missingSource = await client.query(
      `SELECT 1 FROM widgets w
       JOIN query_revisions q ON q.id=w.revision_id
       JOIN dashboards d ON d.id=w.dashboard_id
       WHERE w.dashboard_id=$1 AND COALESCE(w.chart_type, 'table') <> 'text'
         AND NOT (${projectRepo.sourceAccessSql('d.project_id', 'q.connection_id', '$2')})
       LIMIT 1`,
      [dashboard, userId]
    );
    if (missingSource.rows?.length) {
      throw new ForbiddenError('Source access is required for this dashboard history');
    }
  }
  const nextSource = projectRepo.sourceAccessSql('d.project_id', 'r.connection_id', '$5');
  const previousSource = projectRepo.sourceAccessSql('d.project_id', 'old.connection_id', '$5');
  const { rows } = await client.query(
    `UPDATE widgets w SET revision_id=r.id
     FROM query_revisions r, dashboards d WHERE w.dashboard_id=$1 AND w.id=$2 AND r.id=$3
       AND d.id=w.dashboard_id
       AND w.revision_id=$4 AND r.query_id=w.query_id
       AND (
         (d.project_id IS NULL
           AND EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$5 AND connection_id=r.connection_id)
           AND EXISTS (SELECT 1 FROM query_revisions old JOIN connection_grants g ON g.connection_id=old.connection_id WHERE old.id=w.revision_id AND g.user_id=$5))
         OR (d.project_id IS NOT NULL
           AND ${nextSource}
           AND EXISTS (SELECT 1 FROM query_revisions old WHERE old.id=w.revision_id AND ${previousSource}))
       )
     RETURNING w.revision_id`,
    [dashboard, widget, revision, expected, userId]);
  return rows[0];
}

// Legacy clients omit widget ID. Never guess between different publications.
async function resolve(queryId, widgetId, user) {
  const projectSource = projectRepo.sourceAccessSql('d.project_id', 'c.id', '$4');
  const projectPublication = projectPublications.memberPublicationAccessSql('d', '$4');
  const { rows } = await db.query(
    `SELECT DISTINCT r.id AS revision_id, r.sql_text, c.*
     FROM widgets w JOIN query_revisions r ON r.id=w.revision_id
     JOIN connections c ON c.id=r.connection_id JOIN dashboards d ON d.id=w.dashboard_id
     WHERE w.query_id=$1 AND ($2::uuid IS NULL OR w.id=$2)
       AND (
         (d.project_id IS NULL AND (
           ($3='admin' AND EXISTS (SELECT 1 FROM connection_grants WHERE connection_id=c.id AND user_id=$4)) OR
           ($3='viewer' AND EXISTS (SELECT 1 FROM dashboard_grants WHERE dashboard_id=d.id AND user_id=$4)) OR
           ($3='editor' AND d.created_by=$4 AND EXISTS (
             SELECT 1 FROM connection_grants WHERE connection_id=c.id AND user_id=$4
           ))
         ))
         OR
         (d.project_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM project_sources ps
           WHERE ps.project_id=d.project_id AND ps.connection_id=c.id
         ) AND (
           ( $3 IN ('admin','editor') AND ($3='admin' OR d.created_by=$4) AND ${projectSource} )
           OR (
             ${projectPublication}
           )
           OR EXISTS (SELECT 1 FROM dashboard_grants dg
             WHERE dg.dashboard_id=d.id AND dg.user_id=$4)
         ))
       ) LIMIT 2`, [queryId, widgetId, user.role, user.id]);
  return rows.length === 1 ? rows[0] : null;
}

module.exports = { history, publish, resolve };
