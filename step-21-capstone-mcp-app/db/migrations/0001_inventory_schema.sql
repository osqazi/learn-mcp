-- Stockroom Inventory: business data schema (Neon Postgres).
-- One row per company via org_id; RLS enforces tenant isolation.

-- Guarded connector role (no BYPASSRLS).
DO $$
BEGIN
  CREATE ROLE stockroom_connector
    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

CREATE SCHEMA IF NOT EXISTS public;

CREATE TABLE IF NOT EXISTS public.products (
  product_id text PRIMARY KEY,
  org_id text NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  description text,
  unit text NOT NULL DEFAULT 'each',
  reorder_level integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, sku)
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  supplier_id text PRIMARY KEY,
  org_id text NOT NULL,
  name text NOT NULL,
  contact_name text,
  email text,
  phone text,
  terms text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.product_suppliers (
  product_id text NOT NULL REFERENCES public.products(product_id) ON DELETE CASCADE,
  supplier_id text NOT NULL REFERENCES public.suppliers(supplier_id) ON DELETE CASCADE,
  org_id text NOT NULL,
  cost numeric NOT NULL DEFAULT 0,
  lead_days integer NOT NULL DEFAULT 0,
  is_primary boolean NOT NULL DEFAULT false,
  PRIMARY KEY (product_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS public.stock_levels (
  product_id text PRIMARY KEY REFERENCES public.products(product_id) ON DELETE CASCADE,
  org_id text NOT NULL,
  quantity integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  movement_id text PRIMARY KEY,
  org_id text NOT NULL,
  product_id text NOT NULL REFERENCES public.products(product_id) ON DELETE CASCADE,
  quantity integer NOT NULL,
  movement_type text NOT NULL,
  reason text,
  user_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  po_id text PRIMARY KEY,
  org_id text NOT NULL,
  supplier_id text NOT NULL REFERENCES public.suppliers(supplier_id),
  status text NOT NULL DEFAULT 'draft',
  created_by text,
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.purchase_order_lines (
  line_id text PRIMARY KEY,
  po_id text NOT NULL REFERENCES public.purchase_orders(po_id) ON DELETE CASCADE,
  org_id text NOT NULL,
  product_id text NOT NULL REFERENCES public.products(product_id),
  quantity integer NOT NULL,
  unit_cost numeric NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.company_settings (
  org_id text PRIMARY KEY,
  reorder_threshold integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'USD',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Row-level security on every business table.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY['products','suppliers','product_suppliers','stock_levels','stock_movements','purchase_orders','purchase_order_lines','company_settings'])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
  END LOOP;
END $$;

-- Grants for the connector role.
GRANT USAGE ON SCHEMA public TO stockroom_connector;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.products,
  public.suppliers,
  public.product_suppliers,
  public.stock_levels,
  public.stock_movements,
  public.purchase_orders,
  public.purchase_order_lines,
  public.company_settings
TO stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM PUBLIC, stockroom_connector;
REVOKE REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM PUBLIC, stockroom_connector;