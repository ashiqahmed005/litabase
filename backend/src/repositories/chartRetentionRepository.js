function orderedChartIds(chartIds) {
  return [...new Set((chartIds || []).filter(Boolean))].sort();
}

async function lockCharts(client, chartIds) {
  const ids = orderedChartIds(chartIds);
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    'SELECT id, project_id FROM charts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
    [ids]
  );
  return new Map((rows || []).map(row => [row.id, row]));
}

async function removeOrphanCharts(client, chartIds, { locked = false } = {}) {
  const ids = orderedChartIds(chartIds);
  if (!ids.length) return;
  if (!locked) await lockCharts(client, ids);
  await client.query(
    `DELETE FROM charts c
     WHERE c.id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM widgets w WHERE w.chart_id = c.id)
       AND NOT EXISTS (
         SELECT 1 FROM chart_revisions cr
         JOIN dashboard_revision_placements p ON p.chart_revision_id = cr.id
         WHERE cr.chart_id = c.id
       )`,
    [ids]
  );
}

module.exports = { lockCharts, removeOrphanCharts };
