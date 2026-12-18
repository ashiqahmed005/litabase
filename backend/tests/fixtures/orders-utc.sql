-- E1 v1. Disposable PostgreSQL values only. Times for 101–108 are provisional.
WITH orders(id, customer_id, status, order_timestamp, amount) AS (
  VALUES
    (101, 1, 'completed', TIMESTAMPTZ '2026-03-02 00:00Z', 100.00),
    (102, 2, 'completed', TIMESTAMPTZ '2026-03-08 23:59:59Z', 100.00),
    (103, 1, 'completed', TIMESTAMPTZ '2026-03-09 00:00Z', 40.00),
    (104, 2, 'completed', TIMESTAMPTZ '2026-03-12 12:00Z', 110.00),
    (105, 3, 'completed', TIMESTAMPTZ '2026-03-15 10:00Z', 10.00),
    (106, 2, 'cancelled', TIMESTAMPTZ '2026-03-15 11:00Z', 999.00),
    (107, 2, 'completed', TIMESTAMPTZ '2026-03-15 12:00Z', NULL),
    (108, 1, 'completed', TIMESTAMPTZ '2026-03-16 00:00Z', 500.00),
    (109, NULL, 'completed', TIMESTAMPTZ '2026-03-15 19:20Z', 30.00)
), boundary AS (
  SELECT date_trunc('week', TIMESTAMPTZ '2026-03-16 12:00Z' AT TIME ZONE 'UTC') AS cutoff
), periods AS (
  SELECT cutoff - INTERVAL '7 days' AS start_at, cutoff AS end_at FROM boundary
  UNION ALL
  SELECT cutoff - INTERVAL '14 days', cutoff - INTERVAL '7 days' FROM boundary
), totals AS (
  SELECT start_at, sum(amount) AS revenue, count(*)::int AS completed,
         count(amount)::int AS priced, count(*) FILTER (WHERE customer_id IS NULL)::int AS unassigned,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY amount) AS median,
         avg(amount)::numeric(12,2) AS mean
  FROM periods JOIN orders ON (order_timestamp AT TIME ZONE 'UTC') >= start_at
    AND (order_timestamp AT TIME ZONE 'UTC') < end_at
  WHERE status = 'completed'
  GROUP BY start_at
), comparison AS (
  SELECT *, lag(revenue) OVER (ORDER BY start_at) AS previous FROM totals
)
SELECT previous, revenue, revenue - previous AS delta,
       round(100 * (revenue - previous) / nullif(previous, 0), 2) AS pct,
       completed, priced, unassigned, median, mean
FROM comparison WHERE previous IS NOT NULL
