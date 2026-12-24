-- Keep the Worker role separate from the owner that applies migrations.
-- Created through SQL so Neon does not grant it neon_superuser membership.
-- Guarded so re-running this migration on a database where the role already
-- exists (for example a branch created from an earlier step) does not fail.
DO $$
BEGIN
  CREATE ROLE stockroom_connector
    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- This role can work with business rows but cannot change schema, create
-- objects, truncate tables, or inherit the owner's broader privileges.
GRANT USAGE ON SCHEMA public, staging TO stockroom_connector;
REVOKE CREATE ON SCHEMA public, staging FROM PUBLIC, stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  staging.flat_sales,
  staging.order_product_list_items,
  staging.sales_1nf,
  staging.orders_2nf,
  staging.products_2nf,
  staging.order_items_2nf,
  public.customers,
  public.categories,
  public.products,
  public.orders,
  public.order_items
TO stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public, staging FROM CURRENT_USER, PUBLIC, stockroom_connector;
REVOKE REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public, staging FROM PUBLIC, stockroom_connector;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public, staging FROM PUBLIC, stockroom_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, staging REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Existing views/materialized views are not business access paths for the
-- connector. Revoke any accidental grants if one was added before this step.
DO $$
DECLARE
  relation record;
BEGIN
  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm')
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM PUBLIC, stockroom_connector',
      relation.schema_name,
      relation.relation_name
    );
  END LOOP;
END $$;

-- No TO clause means these policies apply to all roles. Missing tenant context
-- yields NULL from current_setting and therefore denies access by default.
ALTER TABLE staging.flat_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.flat_sales FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.flat_sales
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.order_product_list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.order_product_list_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.order_product_list_items
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.sales_1nf ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.sales_1nf FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.sales_1nf
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.orders_2nf ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.orders_2nf FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.orders_2nf
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.products_2nf ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.products_2nf FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.products_2nf
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.order_items_2nf ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.order_items_2nf FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staging.order_items_2nf
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.customers
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.categories
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.products
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.orders
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.order_items
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
