CREATE TABLE delivery_grants (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  dashboard_id UUID REFERENCES dashboards(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, dashboard_id)
);

CREATE VIEW authorized_delivery AS
SELECT u.id AS user_id, d.id AS dashboard_id
FROM users u CROSS JOIN dashboards d
WHERE NOT u.suspended AND (u.role='admin' OR
  (u.role='editor' AND u.id=d.created_by AND EXISTS (
    SELECT 1 FROM delivery_grants g WHERE g.user_id=u.id AND g.dashboard_id=d.id
  )))
AND NOT EXISTS (
  SELECT 1 FROM widgets w LEFT JOIN query_revisions r ON r.id=w.revision_id
  WHERE w.dashboard_id=d.id AND NOT EXISTS (
    SELECT 1 FROM connection_grants c WHERE c.user_id=u.id AND c.connection_id=r.connection_id
  )
);
