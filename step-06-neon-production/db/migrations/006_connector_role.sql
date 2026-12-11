-- Least-privilege connector role for the Worker. It can read/write business rows
-- but cannot change the schema and cannot bypass RLS.
--
-- IMPORTANT: create this role via SQL migration (not the Neon console/API), because
-- console-created roles get neon_superuser membership / BYPASSRLS. This migration
-- creates the role with NOBYPASSRLS; set its password out of band (never commit it):
--   ALTER ROLE mcp_connector WITH PASSWORD '<secret>';
--
-- The migration runs as the owner role. The Worker connects as mcp_connector.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_connector') THEN
    CREATE ROLE mcp_connector LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  ELSE
    ALTER ROLE mcp_connector NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

-- Schema access (no CREATE privilege on public).
REVOKE ALL ON SCHEMA public FROM mcp_connector;
GRANT USAGE ON SCHEMA public TO mcp_connector;

-- Staging is demo/read-only teaching data (no org_id / no RLS). compare_designs reads it.
GRANT USAGE ON SCHEMA staging TO mcp_connector;
GRANT SELECT ON TABLE staging.flat_sales TO mcp_connector;

-- Business tables: read/write rows only. No TRUNCATE, no REFERENCES, no TRIGGER, no DDL.
REVOKE ALL ON TABLE customers, categories, products, orders, order_items FROM mcp_connector;
GRANT SELECT ON TABLE customers, categories, products, orders, order_items TO mcp_connector;
GRANT INSERT ON TABLE orders, order_items TO mcp_connector;

-- Allow the connector to read the migration bookkeeping table if needed (read-only).
GRANT SELECT ON TABLE schema_migrations TO mcp_connector;
