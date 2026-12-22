-- Monthly completed sales revenue
SELECT
  toStartOfMonth(sold_at) AS month,
  sumIf(total_amount, status = 'completed') AS revenue
FROM analytics.sales
GROUP BY month
ORDER BY month;

-- Revenue by product category
SELECT
  p.category,
  sumIf(s.total_amount, s.status = 'completed') AS revenue,
  countIf(s.status = 'completed') AS sales
FROM analytics.sales AS s
JOIN analytics.products AS p USING (product_id)
GROUP BY p.category
ORDER BY revenue DESC;

-- Customer segments by sales region
SELECT
  c.segment,
  s.region,
  countIf(s.status = 'completed') AS completed_sales,
  sumIf(s.total_amount, s.status = 'completed') AS revenue
FROM analytics.sales AS s
JOIN analytics.customers AS c USING (customer_id)
GROUP BY c.segment, s.region
ORDER BY revenue DESC;
