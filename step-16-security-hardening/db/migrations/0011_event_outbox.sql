-- Transactional outbox for MCP Events (step 15). An event is written here in
-- the same transaction as the change that caused it, then published through a
-- queue so a slow subscriber never blocks the tool call.
CREATE TABLE event_outbox (
  event_id text PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  event_type text NOT NULL CHECK (length(trim(event_type)) > 0),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

ALTER TABLE event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON event_outbox
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON event_outbox TO stockroom_connector;