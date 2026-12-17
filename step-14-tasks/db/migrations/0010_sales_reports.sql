-- Durable sales reports (step 13). One row tracks one Workflow run.
-- The Workflow writes the finished report here; status/approval are updated by
-- the Workflow's steps and by the approve_report tool.
CREATE TABLE reports (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  report_id text NOT NULL CHECK (length(trim(report_id)) > 0),
  run_id text NOT NULL CHECK (length(trim(run_id)) > 0),
  user_id text NOT NULL CHECK (length(trim(user_id)) > 0),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'awaiting_approval', 'completed', 'refused', 'failed')),
  current_step text,
  summary jsonb,
  error text,
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, report_id)
);

-- Same tenant isolation pattern as step 7.
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON reports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON reports TO stockroom_connector;