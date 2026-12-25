-- Billing plans and Stripe state (step 20).
-- The three plans are stored here as the source of truth for limits and Stripe
-- price IDs. The setup script fills in the price IDs and Checkout links.
CREATE TABLE billing_plans (
  plan text PRIMARY KEY CHECK (plan IN ('free', 'pro', 'team')),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  seat_limit integer NOT NULL CHECK (seat_limit > 0),
  monthly_tool_calls integer NOT NULL CHECK (monthly_tool_calls > 0),
  monthly_semantic_searches integer NOT NULL CHECK (monthly_semantic_searches > 0),
  monthly_jobs integer NOT NULL CHECK (monthly_jobs > 0),
  stripe_price_id text,
  checkout_link text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO billing_plans (plan, price_cents, seat_limit, monthly_tool_calls, monthly_semantic_searches, monthly_jobs)
VALUES
  ('free', 0, 1, 500, 50, 3),
  ('pro', 2900, 5, 10000, 1000, 50),
  ('team', 9900, 25, 50000, 5000, 300)
ON CONFLICT (plan) DO NOTHING;

-- One row per company: the current plan and the Stripe IDs behind it.
-- plan_changed_event_at is the Stripe event timestamp (Unix seconds) of the
-- last applied change, so a late older event cannot undo a newer change.
CREATE TABLE company_plans (
  org_id text PRIMARY KEY CHECK (length(trim(org_id)) > 0),
  plan text NOT NULL DEFAULT 'free' REFERENCES billing_plans(plan),
  stripe_customer_id text,
  stripe_subscription_id text UNIQUE,
  plan_changed_event_at bigint NOT NULL DEFAULT 0,
  plan_changed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON company_plans
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Checkout sessions are created by the server for one company and recorded
-- here BEFORE the user is sent to Stripe. The webhook finds the company from
-- this record (by session ID), never from metadata or the client.
CREATE TABLE billing_checkout_sessions (
  stripe_session_id text PRIMARY KEY CHECK (length(trim(stripe_session_id)) > 0),
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  plan text NOT NULL REFERENCES billing_plans(plan),
  created_by text NOT NULL CHECK (length(trim(created_by)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

ALTER TABLE billing_checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_checkout_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON billing_checkout_sessions
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Stripe event IDs already processed. A repeated delivery finds its event ID
-- here and changes nothing.
CREATE TABLE stripe_events (
  event_id text PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  event_type text NOT NULL CHECK (length(trim(event_type)) > 0),
  event_created bigint NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stripe_events
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT ON billing_plans TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON company_plans, billing_checkout_sessions, stripe_events TO stockroom_connector;

-- A Stripe webhook has no signed-in user, so no tenant is set and forced RLS
-- hides every row. These two functions are the ONE narrow lookup: each returns
-- only the company ID for a Stripe session or subscription ID, nothing else.
-- They are SECURITY DEFINER and execute is revoked from PUBLIC.
CREATE FUNCTION billing_session_org(p_session_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$ SELECT org_id FROM billing_checkout_sessions WHERE stripe_session_id = p_session_id $$;

CREATE FUNCTION billing_subscription_org(p_subscription_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$ SELECT org_id FROM company_plans WHERE stripe_subscription_id = p_subscription_id $$;

REVOKE ALL ON FUNCTION billing_session_org(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION billing_subscription_org(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_session_org(text) TO stockroom_connector;
GRANT EXECUTE ON FUNCTION billing_subscription_org(text) TO stockroom_connector;
