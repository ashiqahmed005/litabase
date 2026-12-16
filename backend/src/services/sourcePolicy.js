const { verifiedTls } = require('../config/tls');
const { ForbiddenError } = require('../errors/AppError');

function sourceTls(enabled) {
  return enabled ? verifiedTls(process.env.SOURCE_CA_FILE) : false;

}

// Check effective table privileges as a deployment guard. Operators must also
// restrict the login's visible data and audit routines on the source server.
async function startPostgresRead(client) {
  await client.query('BEGIN READ ONLY');
  const result = await client.query(`
    SELECT NOT (
      rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles privileged
        WHERE privileged.rolname IN (
          'pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files'
        ) AND (pg_catalog.pg_has_role(session_user, privileged.oid, 'MEMBER')
               OR pg_catalog.pg_has_role(current_user, privileged.oid, 'MEMBER'))
      )
      OR has_database_privilege(current_database(), 'CREATE')
      OR EXISTS (
        SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_'
        AND has_schema_privilege(n.oid, 'CREATE')
      )
      OR EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE c.relkind IN ('r','p','v','f') AND n.nspname !~ '^pg_'
        AND (has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
             OR has_any_column_privilege(c.oid, 'INSERT, UPDATE'))
      )
    ) AS restricted FROM pg_roles WHERE rolname=current_user
  `);
  if (result.rows[0]?.restricted !== true) throw new ForbiddenError('Use a restricted read-only PostgreSQL login');
}

async function startMysqlRead(conn) {
  const [rows] = await conn.query('SHOW GRANTS');
  const allowed = rows.length && rows.every(row => {
    const grant = Object.values(row)[0];
    return /^GRANT (USAGE|SELECT|SHOW VIEW)(, (SELECT|SHOW VIEW))* ON /i.test(grant)
      && !/WITH GRANT OPTION/i.test(grant);
  });
  if (!allowed) throw new ForbiddenError('Use a dedicated SELECT-only MySQL login');
  await conn.query('START TRANSACTION READ ONLY');
}

module.exports = { sourceTls, startPostgresRead, startMysqlRead };
