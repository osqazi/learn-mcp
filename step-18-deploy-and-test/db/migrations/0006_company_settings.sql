-- Per-company settings. One row per company; RLS scopes by org_id.
CREATE TABLE IF NOT EXISTS staging.company_settings (
  org_id text PRIMARY KEY,
  currency text NOT NULL DEFAULT 'USD',
  fiscal_year_start text NOT NULL DEFAULT '01-01',
  sales_threshold numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE staging.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON staging.company_settings
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Grant the connector role access (no BYPASSRLS).
GRANT SELECT, INSERT, UPDATE, DELETE ON staging.company_settings TO stockroom_connector;