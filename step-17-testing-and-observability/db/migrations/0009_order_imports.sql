-- Bulk order imports (step 12). One imports row tracks one CSV upload.
-- import_rows records the outcome of each CSV data row, keyed by import and
-- row number, so a retried queue message never writes the same row twice.
CREATE TABLE imports (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  import_id text NOT NULL CHECK (length(trim(import_id)) > 0),
  user_id text NOT NULL CHECK (length(trim(user_id)) > 0),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'refused', 'failed')),
  total_rows integer NOT NULL CHECK (total_rows > 0),
  total_batches integer NOT NULL CHECK (total_batches > 0),
  rows_done integer NOT NULL DEFAULT 0 CHECK (rows_done >= 0),
  rows_failed integer NOT NULL DEFAULT 0 CHECK (rows_failed >= 0),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE import_rows (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  import_id text NOT NULL,
  row_no integer NOT NULL CHECK (row_no > 0),
  status text NOT NULL CHECK (status IN ('done', 'failed')),
  order_id text,
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id) REFERENCES imports (org_id, import_id) ON DELETE CASCADE
);

-- Same tenant isolation pattern as step 7: missing tenant context denies all.
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON imports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_rows
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Grant the connector role access (no BYPASSRLS).
GRANT SELECT, INSERT, UPDATE, DELETE ON imports, import_rows TO stockroom_connector;
