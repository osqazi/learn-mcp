-- Per-company playbook settings. One row per company; RLS scopes by org_id.
-- Stored as plain data; rendered into the company-playbook skill as quoted text.
CREATE TABLE IF NOT EXISTS staging.company_playbook (
  org_id text PRIMARY KEY,
  sales_targets text NOT NULL DEFAULT '',
  product_terms text NOT NULL DEFAULT '',
  sign_off_steps text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE staging.company_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_playbook FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON staging.company_playbook
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Grant the connector role access (no BYPASSRLS).
GRANT SELECT, INSERT, UPDATE, DELETE ON staging.company_playbook TO stockroom_connector;