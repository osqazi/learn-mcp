import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleStripeWebhook } from "../src/billing";
import { companyUsage, usageMonth } from "../src/company-usage";
import { handleQueueBatch } from "../src/import-consumer";
import { IncomingRequest, mcpFetch } from "./helpers";

// The sales database is Postgres behind Hyperdrive. These billing tests run
// without a Postgres server, so replace ../src/database with a small in-memory
// fake that understands only the billing, report and import SQL they send.
// The SQL that must not cross companies (the two narrow webhook lookups) is
// modelled the way the migration defines it: it takes only an ID and returns
// only the company ID. Tenant calls are scoped to the tenant the caller passes.

type PlanName = "free" | "pro" | "team";

type BillingPlanRow = {
  plan: PlanName;
  price_cents: number;
  seat_limit: number;
  monthly_tool_calls: number;
  monthly_semantic_searches: number;
  monthly_jobs: number;
};

type CompanyPlanRow = {
  org_id: string;
  plan: PlanName;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan_changed_event_at: number;
  plan_changed_at: string;
};

type TestStore = {
  billingPlans: Record<PlanName, BillingPlanRow>;
  companyPlans: Map<string, CompanyPlanRow>;
  sessions: Map<string, { stripe_session_id: string; org_id: string; plan: PlanName; completed_at: string | null }>;
  events: Map<string, { event_id: string; org_id: string; event_type: string; event_created: number }>;
  reports: Map<string, { org_id: string; report_id: string; run_id: string; status: string; current_step: string | null; error: string | null }>;
  imports: Map<string, { org_id: string; import_id: string; user_id: string; status: string; reason: string | null }>;
  ordersWritten: number;
  planUpdates: number;
};

function createStore(): TestStore {
  return {
    billingPlans: {
      free: { plan: "free", price_cents: 0, seat_limit: 1, monthly_tool_calls: 500, monthly_semantic_searches: 50, monthly_jobs: 3 },
      pro: { plan: "pro", price_cents: 2900, seat_limit: 5, monthly_tool_calls: 10000, monthly_semantic_searches: 1000, monthly_jobs: 50 },
      team: { plan: "team", price_cents: 9900, seat_limit: 25, monthly_tool_calls: 50000, monthly_semantic_searches: 5000, monthly_jobs: 300 },
    },
    companyPlans: new Map(),
    sessions: new Map(),
    events: new Map(),
    reports: new Map(),
    imports: new Map(),
    ordersWritten: 0,
    planUpdates: 0,
  };
}

const holder = vi.hoisted(() => ({
  state: null as null | TestStore,
}));

function makeFakeClient(state: TestStore, orgId: string | null) {
  const rows = (result: Array<Record<string, unknown>> = []) => ({ rows: result, rowCount: result.length });
  const changed = (count = 1) => ({ rows: [], rowCount: count });
  const requireTenant = () => {
    if (!orgId) throw new Error("a tenant must be set for this query");
    return orgId;
  };

  return {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();

      // Narrow SECURITY DEFINER lookups: they run without a tenant and return
      // only the company ID for the Stripe ID that is stored on the server.
      if (text.startsWith("SELECT billing_session_org(")) {
        const session = state.sessions.get(params[0] as string);
        return rows([{ org_id: session?.org_id ?? null }]);
      }
      if (text.startsWith("SELECT billing_subscription_org(")) {
        const subscriptionId = params[0] as string;
        for (const plan of state.companyPlans.values()) {
          if (plan.stripe_subscription_id === subscriptionId) return rows([{ org_id: plan.org_id }]);
        }
        return rows([{ org_id: null }]);
      }

      // Plan reads (tenant-scoped through row-level security).
      if (text.startsWith("SELECT plan FROM company_plans")) {
        const org = requireTenant();
        if (params[0] !== org) return rows([]);
        const plan = state.companyPlans.get(org);
        return rows(plan ? [{ plan: plan.plan }] : []);
      }
      if (text.startsWith("SELECT plan, price_cents, seat_limit, monthly_tool_calls")) {
        const plan = state.billingPlans[params[0] as PlanName];
        return rows(plan ? [{ ...plan }] : []);
      }
      if (text.startsWith("SELECT plan, price_cents FROM billing_plans")) {
        const plan = state.billingPlans[params[0] as PlanName];
        return rows(plan ? [{ plan: plan.plan, price_cents: plan.price_cents }] : []);
      }

      // Webhook writes.
      if (text.startsWith("INSERT INTO stripe_events")) {
        const [eventId, eventOrg, eventType, eventCreated] = params as [string, string, string, number];
        if (state.events.has(eventId)) return { rows: [], rowCount: 0 };
        state.events.set(eventId, { event_id: eventId, org_id: eventOrg, event_type: eventType, event_created: eventCreated });
        return rows([{ event_id: eventId }]);
      }
      if (text.startsWith("INSERT INTO company_plans")) {
        const org = requireTenant();
        if (params[0] !== org) throw new Error("tenant mismatch");
        if (!state.companyPlans.has(org)) {
          state.companyPlans.set(org, {
            org_id: org,
            plan: "free",
            stripe_customer_id: null,
            stripe_subscription_id: null,
            plan_changed_event_at: 0,
            plan_changed_at: "",
          });
        }
        return changed(0);
      }
      if (text.startsWith("SELECT plan, plan_changed_event_at FROM company_plans")) {
        const org = requireTenant();
        if (params[0] !== org) return rows([]);
        const row = state.companyPlans.get(org);
        return rows(row ? [{ plan: row.plan, plan_changed_event_at: row.plan_changed_event_at }] : []);
      }
      if (text.startsWith("SELECT plan FROM billing_checkout_sessions")) {
        const org = requireTenant();
        const session = state.sessions.get(params[0] as string);
        // Row-level security hides another company's Checkout session.
        return rows(session && session.org_id === org ? [{ plan: session.plan }] : []);
      }
      if (text.startsWith("UPDATE company_plans SET plan = $2")) {
        const org = requireTenant();
        const [targetOrg, plan, customerId, subscriptionId, changedAt] = params as [
          string,
          PlanName,
          string | null,
          string | null,
          number,
        ];
        const row = state.companyPlans.get(targetOrg);
        if (targetOrg !== org || !row) return changed(0);
        row.plan = plan;
        if (customerId) row.stripe_customer_id = customerId;
        if (subscriptionId) row.stripe_subscription_id = subscriptionId;
        row.plan_changed_event_at = Number(changedAt);
        row.plan_changed_at = new Date().toISOString();
        state.planUpdates += 1;
        return changed(1);
      }
      if (text.startsWith("UPDATE company_plans SET plan = 'free'")) {
        const org = requireTenant();
        const [targetOrg, changedAt, subscriptionId] = params as [string, number, string];
        const row = state.companyPlans.get(targetOrg);
        if (targetOrg !== org || !row || row.stripe_subscription_id !== subscriptionId) return changed(0);
        row.plan = "free";
        row.stripe_subscription_id = null;
        row.plan_changed_event_at = Number(changedAt);
        row.plan_changed_at = new Date().toISOString();
        state.planUpdates += 1;
        return changed(1);
      }
      if (text.startsWith("UPDATE billing_checkout_sessions SET completed_at")) {
        const session = state.sessions.get(params[0] as string);
        if (session) session.completed_at = new Date().toISOString();
        return changed(session ? 1 : 0);
      }

      // Report refusal written by the workflow's run-time plan check.
      if (text.startsWith("INSERT INTO reports") && text.includes("'refused'")) {
        const org = requireTenant();
        const [reportOrg, reportId, runId, , currentStep, error] = params as [string, string, string, string, string, string];
        if (reportOrg !== org) throw new Error("tenant mismatch");
        state.reports.set(`${org}:${reportId}`, {
          org_id: org,
          report_id: reportId,
          run_id: runId,
          status: "refused",
          current_step: currentStep,
          error,
        });
        return changed(1);
      }

      // Import refusal written by the consumer's run-time plan check.
      if (text.startsWith("UPDATE imports SET status = 'refused'")) {
        const org = requireTenant();
        const [importOrg, importId, userId, reason] = params as [string, string, string, string];
        const record = state.imports.get(`${importOrg}:${importId}`);
        if (
          importOrg !== org ||
          !record ||
          record.user_id !== userId ||
          (record.status !== "queued" && record.status !== "running")
        ) {
          return changed(0);
        }
        record.status = "refused";
        record.reason = reason;
        return changed(1);
      }

      throw new Error(`Fake billing database does not handle: ${text.slice(0, 100)}`);
    },
  };
}

vi.mock("../src/database", () => ({
  createDatabaseClient: () => {
    throw new Error("not used in billing rule tests");
  },
  tenantHyperdriveBinding: () => "HYPERDRIVE",
  tenantConnectionString: () => "postgresql://unused",
  withTenantTransaction: async (client: unknown, _ctx: unknown, work: (c: unknown) => Promise<unknown>) => work(client),
  forTenant: async (_conn: string, ctx: { orgId: string }, work: (c: unknown) => Promise<unknown>) =>
    work(makeFakeClient(holder.state as TestStore, ctx.orgId)),
  forTenantEnv: async (_env: unknown, ctx: { orgId: string }, work: (c: unknown) => Promise<unknown>) =>
    work(makeFakeClient(holder.state as TestStore, ctx.orgId)),
  withDatabase: async (_conn: string, work: (c: unknown) => Promise<unknown>) =>
    work(makeFakeClient(holder.state as TestStore, null)),
}));

function state(): TestStore {
  if (!holder.state) throw new Error("fake billing store is not set");
  return holder.state;
}

function seedCompany(orgId: string, plan: PlanName, subscriptionId: string | null = null): void {
  state().companyPlans.set(orgId, {
    org_id: orgId,
    plan,
    stripe_customer_id: null,
    stripe_subscription_id: subscriptionId,
    plan_changed_event_at: 0,
    plan_changed_at: "",
  });
}

function seedSession(sessionId: string, orgId: string, plan: PlanName): void {
  state().sessions.set(sessionId, { stripe_session_id: sessionId, org_id: orgId, plan, completed_at: null });
}

function parseRpc(text: string): any {
  const dataLine = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data:"));
  return JSON.parse(dataLine ? dataLine.slice("data:".length).trim() : text);
}

// --- Stripe webhook signature and post helper --------------------------------

const WEBHOOK_SECRET = "whsec_test_4f2c1d0a9b8e7f6a5d4c3b2a";

async function signatureHeader(body: string, secret: string, timestamp: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

function webhookEnv() {
  return {
    HYPERDRIVE: { connectionString: "postgresql://unused" },
    BETTER_AUTH_URL: "https://example.test",
    STRIPE_SECRET_KEY: "sk_test_placeholder",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  } as any;
}

async function sendEvent(event: unknown): Promise<{ status: number; body: any }> {
  const raw = JSON.stringify(event);
  const now = Math.floor(Date.now() / 1000);
  const header = await signatureHeader(raw, WEBHOOK_SECRET, now);
  const request = new Request("https://example.test/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": header, "content-type": "application/json" },
    body: raw,
  });
  const response = await handleStripeWebhook(request, webhookEnv());
  return { status: response.status, body: await response.json() };
}

function checkoutEvent(
  id: string,
  created: number,
  sessionId: string,
  metadata: Record<string, string> = {},
  customer = "cus_test_a",
  subscription = "sub_test_a",
) {
  return {
    id,
    type: "checkout.session.completed",
    created,
    data: { object: { id: sessionId, object: "checkout.session", customer, subscription, metadata } },
  };
}

function deletedEvent(id: string, created: number, subscriptionId = "sub_test_a") {
  return {
    id,
    type: "customer.subscription.deleted",
    created,
    data: { object: { id: subscriptionId, object: "subscription", status: "canceled" } },
  };
}

beforeEach(() => {
  holder.state = createStore();
});

describe("billing: a webhook changes only the company recorded with Stripe", () => {
  it("a session recorded for company A cannot change company B's plan, even when metadata names B", async () => {
    seedCompany("org-a", "free");
    seedCompany("org-b", "free");
    seedSession("cs_test_a", "org-a", "pro");

    const res = await sendEvent(
      checkoutEvent("evt_cross", 2000, "cs_test_a", { org_id: "org-b", orgId: "org-b", company: "org-b" }),
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, result: "applied" });

    // The stored session row names company A, so only A is upgraded.
    expect(state().companyPlans.get("org-a")?.plan).toBe("pro");
    expect(state().companyPlans.get("org-b")?.plan).toBe("free");
    expect(state().events.get("evt_cross")?.org_id).toBe("org-a");
  });

  it("changes the plan once when the same event is delivered twice", async () => {
    seedCompany("org-dup", "free");
    seedSession("cs_test_dup", "org-dup", "pro");
    const event = checkoutEvent("evt_dup", 2000, "cs_test_dup");

    const first = await sendEvent(event);
    expect(first.body).toEqual({ received: true, result: "applied" });
    const updatesAfterFirst = state().planUpdates;

    const second = await sendEvent(event);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ received: true, result: "duplicate" });
    expect(state().planUpdates).toBe(updatesAfterFirst);
    expect(state().companyPlans.get("org-dup")?.plan).toBe("pro");
    expect(state().events.size).toBe(1);
  });

  it("an older event arriving after a newer one does not undo it", async () => {
    seedCompany("org-stale", "free");
    seedSession("cs_test_stale", "org-stale", "pro");

    // Newer checkout event upgrades the company to Pro.
    const upgrade = await sendEvent(checkoutEvent("evt_new", 2000, "cs_test_stale"));
    expect(upgrade.body.result).toBe("applied");
    expect(state().companyPlans.get("org-stale")?.plan).toBe("pro");

    // An older cancellation event arrives late: it must not downgrade Pro.
    const lateDelete = await sendEvent(deletedEvent("evt_late_delete", 1000));
    expect(lateDelete.status).toBe(200);
    expect(lateDelete.body.result).toBe("stale");
    expect(state().companyPlans.get("org-stale")?.plan).toBe("pro");

    // A newer cancellation applies and moves the company to Free.
    const cancel = await sendEvent(deletedEvent("evt_cancel", 3000));
    expect(cancel.body.result).toBe("applied");
    expect(state().companyPlans.get("org-stale")?.plan).toBe("free");

    // An older checkout event arrives after the cancellation: it must not undo it.
    const lateCheckout = await sendEvent(checkoutEvent("evt_late_checkout", 2500, "cs_test_stale"));
    expect(lateCheckout.body.result).toBe("stale");
    expect(state().companyPlans.get("org-stale")?.plan).toBe("free");
  });
});

describe("billing: twenty tool calls at once cannot pass the usage limit", () => {
  it("counts concurrent calls one at a time in the Durable Object", async () => {
    state().billingPlans.free.monthly_tool_calls = 10;
    const orgId = `org-race-${crypto.randomUUID()}`;
    seedCompany(orgId, "free");
    const tenant = { userId: "user-race", orgId, role: "admin", tier: "shared" as const, email: "race@example.com" };

    const responses = await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        const request = new IncomingRequest("http://example.com/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 500 + i,
            method: "tools/call",
            params: { name: "whoami", arguments: {} },
          }),
        });
        const response = await mcpFetch(request, tenant as any);
        expect(response.status).toBe(200);
        return parseRpc(await response.text());
      }),
    );

    const ok = responses.filter((r) => !r.result.isError);
    const limited = responses.filter((r) => r.result.isError);
    expect(ok).toHaveLength(10);
    expect(limited).toHaveLength(10);
    for (const r of limited) {
      const message = String(r.result.content[0].text);
      expect(message).toContain("Monthly limit reached");
      expect(message).toContain("10 tool calls");
    }

    const usage = await companyUsage(env as any, tenant as any).getUsage(usageMonth());
    expect(usage.toolCalls).toBe(10);
  });
});

describe("billing: a cancellation stops queued work at its next run-time check", () => {
  it("stops a queued report instead of finishing on a plan the company no longer has", async () => {
    const orgId = `org-report-cancel-${crypto.randomUUID()}`;
    // The report was queued while the company was on Pro. The subscription was
    // then cancelled and the webhook moved the company to Free before the first
    // workflow step ran.
    seedCompany(orgId, "free");

    const instance = await env.REPORT_WORKFLOW.create({
      params: { orgId, userId: "user-report-cancel", role: "admin", plan: "pro" },
    });

    let status = "queued";
    for (let i = 0; i < 100 && status !== "complete" && status !== "errored" && status !== "terminated"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = (await instance.status()).status;
    }
    expect(status).toBe("complete");

    const report = state().reports.get(`${orgId}:report-${instance.id}`);
    expect(report?.status).toBe("refused");
    expect(report?.current_step).toBe("read-orders");
    expect(report?.error).toContain("plan changed from pro to free");
    expect(state().reports.size).toBe(1);
  }, 30_000);

  it("stops a queued import at the next batch and writes no rows", async () => {
    const orgId = `org-import-cancel-${crypto.randomUUID()}`;
    const userId = "user-import-cancel";
    // The import was queued while the company was on Pro; the cancellation
    // moved it to Free before the first batch was consumed.
    seedCompany(orgId, "free");
    await env.DB.exec(
      "CREATE TABLE IF NOT EXISTS member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text, created_at integer);" +
        "CREATE TABLE IF NOT EXISTS tenants (org_id text PRIMARY KEY NOT NULL, tier text NOT NULL DEFAULT 'shared', db_binding text NOT NULL DEFAULT 'HYPERDRIVE');",
    );
    await env.DB.prepare(
      "INSERT OR REPLACE INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
    )
      .bind(`mem-${orgId}`, orgId, userId, "admin", Date.now())
      .run();
    const importId = "imp-cancel";
    state().imports.set(`${orgId}:${importId}`, {
      org_id: orgId,
      import_id: importId,
      user_id: userId,
      status: "queued",
      reason: null,
    });

    let acks = 0;
    let retries = 0;
    await handleQueueBatch(
      {
        queue: "learn-mcp-step-20-order-imports",
        messages: [
          {
            body: {
              orgId,
              userId,
              requestId: "req-import-cancel",
              importId,
              batchNo: 1,
              plan: "pro",
              rows: [{ rowNo: 1, fields: ["IMP-CANCEL-1", "cust-1", "2026-11-02", "prod-1", "1"] }],
            },
            ack: () => {
              acks += 1;
            },
            retry: () => {
              retries += 1;
            },
          },
        ],
      } as any,
      { DB: env.DB, HYPERDRIVE: {} as Hyperdrive },
    );

    expect(acks).toBe(1);
    expect(retries).toBe(0);
    const record = state().imports.get(`${orgId}:${importId}`);
    expect(record?.status).toBe("refused");
    expect(record?.reason).toContain("plan changed from pro to free");
    expect(state().ordersWritten).toBe(0);
  });
});
