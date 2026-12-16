-- Local demo only. Run after seed.sql as the owner of the demo database.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='demo_reader') THEN
    CREATE ROLE demo_reader LOGIN PASSWORD 'demo';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO demo_reader;
GRANT SELECT ON customers, products, categories, orders, order_items TO demo_reader;
