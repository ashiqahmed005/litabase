-- Canonical E1 synthetic orders. Rows 101–108 are the baseline; row 109 adds an unassigned customer.
-- The comparison uses a fixed UTC clock and does not read or write any tables.
-- To check the expected results, install backend dependencies and run
-- node backend/tests/security-integration.js from the repository root with Docker running.
WITH orders(id, customer_id, status, order_timestamp, amount) AS (
  VALUES
    (101, 1, 'completed', TIMESTAMPTZ '2026-03-02 10:15:00Z', 100.00),
    (102, 2, 'completed', TIMESTAMPTZ '2026-03-04 14:20:00Z', 100.00),
    (103, 1, 'cancelled', TIMESTAMPTZ '2026-03-07 09:00:00Z', 60.00),
    (104, 1, 'completed', TIMESTAMPTZ '2026-03-09 11:00:00Z', 40.00),
    (105, 2, 'completed', TIMESTAMPTZ '2026-03-11 16:45:00Z', 110.00),
    (106, 3, 'completed', TIMESTAMPTZ '2026-03-13 18:30:00Z', 10.00),
    (107, 1, 'completed', TIMESTAMPTZ '2026-03-14 20:00:00Z', NULL),
    (108, 2, 'pending', TIMESTAMPTZ '2026-03-15 08:30:00Z', 50.00),
    (109, NULL, 'completed', TIMESTAMPTZ '2026-03-15 19:20:00Z', 30.00)
), cutoff_orders(order_timestamp, amount) AS (
  -- Exercise the same week predicates with rows that fall exactly on the cutoffs.
  VALUES
    (TIMESTAMPTZ '2026-03-02 00:00:00Z', 100.00),
    (TIMESTAMPTZ '2026-03-08 23:59:59Z', 25.00),
    (TIMESTAMPTZ '2026-03-09 00:00:00Z', 50.00),
    (TIMESTAMPTZ '2026-03-16 00:00:00Z', 500.00)
), fixture_orders AS (
  SELECT 'canonical' AS fixture_case, customer_id, status, order_timestamp, amount FROM orders
  UNION ALL
  SELECT 'cutoff', 1, 'completed', order_timestamp, amount FROM cutoff_orders
), boundary AS (
  SELECT date_trunc('week', TIMESTAMPTZ '2026-03-16 12:00Z' AT TIME ZONE 'UTC') AS cutoff
), periods AS (
  SELECT cutoff - INTERVAL '7 days' AS start_at, cutoff AS end_at FROM boundary
  UNION ALL
  SELECT cutoff - INTERVAL '14 days', cutoff - INTERVAL '7 days' FROM boundary
), totals AS (
  SELECT fixture_case, start_at, sum(amount) AS revenue, count(*)::int AS completed,
         count(amount)::int AS priced, count(*) FILTER (WHERE customer_id IS NULL)::int AS unassigned,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY amount) AS median,
         avg(amount)::numeric(12,2) AS mean
  FROM periods JOIN fixture_orders ON (order_timestamp AT TIME ZONE 'UTC') >= start_at
    AND (order_timestamp AT TIME ZONE 'UTC') < end_at
  WHERE status = 'completed'
  GROUP BY fixture_case, start_at
), comparison AS (
  SELECT *, lag(revenue) OVER (PARTITION BY fixture_case ORDER BY start_at) AS previous FROM totals
)
SELECT fixture_case, previous, revenue, revenue - previous AS delta,
       round(100 * (revenue - previous) / nullif(previous, 0), 2) AS pct,
       completed, priced, unassigned, median, mean
FROM comparison WHERE previous IS NOT NULL
ORDER BY fixture_case
