// Keep the administrator review token and grant-time comparison in sync.
module.exports = function shareSnapshotExpression() {
  return `md5(jsonb_build_object(
    'name', d.name,
    'description', d.description,
    'layout', d.layout,
    'widgets', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', w.id,
      'query_id', w.query_id,
      'revision_id', w.revision_id,
      'title', w.title,
      'chart_type', w.chart_type,
      'chart_config', w.chart_config,
      'position', w.position
    ) ORDER BY w.id) FROM widgets w WHERE w.dashboard_id=d.id), '[]'::jsonb)
  )::text)`;
};
