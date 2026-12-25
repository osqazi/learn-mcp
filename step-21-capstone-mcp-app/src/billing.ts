/**
 * Billing with Stripe in test mode (step 20).
 *
 * - The server creates a Checkout Session for the signed-in company and
 *   records its ID in Neon before the user pays. Nothing client-controlled is
 *   sent to Stripe: no metadata and no company or user ID.
 * - The webhook verifies Stripe's signature on the raw request body, finds the
 *   company from that stored session ID through one narrow lookup (forced RLS
 *   hides the record from a webhook with no tenant), then sets the tenant with
 *   the step 6 helper before it changes the plan.
 * - Each Stripe event is applied once (its event ID is stored), and an event
 *   older than the last applied plan change is ignored.
 */
import type { Client } from "pg";
import { forTenant, withDatabase } from "./database";

export type PlanId = "free" | "pro" | "team";
export type PaidPlanId = "pro" | "team";

/** The Worker env parts billing needs. Plans and Stripe state live in the shared database. */
export type BillingEnv = {
  HYPERDRIVE: Hyperdrive;
  BETTER_AUTH_URL: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
};

export type BillingTenant = {
  orgId: string;
  userId: string;
  tier: string;
  dbBinding?: string;
};

const STRIPE_API = "https://api.stripe.com/v1";

/** How old a signed webhook timestamp may be, in seconds. */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compare two strings without stopping at the first different character. */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify Stripe's `Stripe-Signature` header against the exact raw request body
 * and the webhook signing secret. Returns false for a missing, malformed,
 * tampered or too-old signature.
 */
export async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options: { toleranceSeconds?: number; nowSeconds?: number } = {},
): Promise<boolean> {
  if (!rawBody || !signatureHeader || !secret) return false;

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const pair = part.trim();
    const separator = pair.indexOf("=");
    if (separator < 1) continue;
    const key = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (key === "t" && /^\d+$/u.test(value)) timestamp = Number(value);
    else if (key === "v1" && /^[0-9a-f]{64}$/iu.test(value)) signatures.push(value.toLowerCase());
  }
  if (timestamp === null || signatures.length === 0) return false;

  const tolerance = options.toleranceSeconds ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > tolerance) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${rawBody}`));
  const expected = toHex(new Uint8Array(mac));
  return signatures.some((candidate) => timingSafeEqualHex(candidate, expected));
}

async function stripeRequest<T>(
  env: BillingEnv,
  method: "GET" | "POST",
  path: string,
  params?: URLSearchParams,
): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new Error("Stripe is not set up. Set STRIPE_SECRET_KEY first.");
  const response = await fetch(`${STRIPE_API}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: params?.toString(),
  });
  if (!response.ok) {
    // Do not log Stripe's message: it can echo request values.
    console.error("Stripe API request failed", path, response.status);
    throw new Error("The payment provider did not create a checkout page. Try again later.");
  }
  return (await response.json()) as T;
}

/**
 * Create a Stripe Checkout Session for the signed-in company and record its ID
 * in Neon. The caller has already checked that the user is an owner or admin.
 */
export async function createCompanyCheckoutSession(
  env: BillingEnv,
  tenant: BillingTenant,
  plan: PaidPlanId,
): Promise<{ sessionId: string; url: string }> {
  const connectionString = env.HYPERDRIVE.connectionString;

  // Read the Stripe price for this plan from the tenant's plan catalogue.
  const priceId = await forTenant(connectionString, { orgId: tenant.orgId }, async (client) => {
    const res = await client.query("SELECT stripe_price_id FROM billing_plans WHERE plan = $1", [plan]);
    return (res.rows[0]?.stripe_price_id as string | null | undefined) ?? null;
  });
  if (!priceId) {
    throw new Error("The plan is not set up in Stripe. Run npm run stripe:setup first.");
  }

  const params = new URLSearchParams();
  params.set("mode", "subscription");
  params.set("line_items[0][price]", priceId);
  params.set("line_items[0][quantity]", "1");
  params.set("success_url", `${env.BETTER_AUTH_URL}/?checkout=success`);
  params.set("cancel_url", `${env.BETTER_AUTH_URL}/?checkout=cancelled`);
  // No company ID and no metadata go to Stripe: the webhook finds the company
  // only from the session ID this server records below.

  const session = await stripeRequest<{ id?: string; url?: string }>(env, "POST", "checkout/sessions", params);
  if (!session.id || !session.url) {
    throw new Error("The payment provider did not return a checkout link. Try again later.");
  }

  await forTenant(connectionString, { orgId: tenant.orgId }, async (client) => {
    await client.query(
      "INSERT INTO billing_checkout_sessions (stripe_session_id, org_id, plan, created_by) VALUES ($1, $2, $3, $4)",
      [session.id, tenant.orgId, plan, tenant.userId],
    );
  });

  return { sessionId: session.id, url: session.url };
}

type StripeEvent = {
  id?: unknown;
  type?: unknown;
  created?: unknown;
  data?: { object?: Record<string, unknown> };
};

type WebhookOutcome = "applied" | "duplicate" | "stale" | "ignored" | "noted";

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** One narrow lookup: the company ID for a stored Checkout session ID, nothing else. */
async function lookupSessionOrg(env: BillingEnv, sessionId: string): Promise<string | null> {
  return withDatabase(env.HYPERDRIVE.connectionString, async (client) => {
    const res = await client.query<{ org_id: string | null }>("SELECT billing_session_org($1) AS org_id", [sessionId]);
    return res.rows[0]?.org_id ?? null;
  });
}

/** One narrow lookup: the company ID for a stored subscription ID, nothing else. */
async function lookupSubscriptionOrg(env: BillingEnv, subscriptionId: string): Promise<string | null> {
  return withDatabase(env.HYPERDRIVE.connectionString, async (client) => {
    const res = await client.query<{ org_id: string | null }>("SELECT billing_subscription_org($1) AS org_id", [subscriptionId]);
    return res.rows[0]?.org_id ?? null;
  });
}

type EventIdentity = { eventId: string; eventType: string; created: number; orgId: string };

/**
 * Store the event ID once. Returns false when this event was already
 * processed, so a repeated delivery changes nothing.
 */
async function claimEvent(client: Client, event: EventIdentity): Promise<boolean> {
  const res = await client.query(
    "INSERT INTO stripe_events (event_id, org_id, event_type, event_created) VALUES ($1, $2, $3, $4) " +
      "ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
    [event.eventId, event.orgId, event.eventType, event.created],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Make sure the company has a plan row and lock it for this tenant transaction. */
async function lockCompanyPlan(client: Client, orgId: string): Promise<{ plan: string; lastEventAt: number }> {
  await client.query("INSERT INTO company_plans (org_id) VALUES ($1) ON CONFLICT (org_id) DO NOTHING", [orgId]);
  const res = await client.query<{ plan: string; plan_changed_event_at: string | number }>(
    "SELECT plan, plan_changed_event_at FROM company_plans WHERE org_id = $1 FOR UPDATE",
    [orgId],
  );
  const row = res.rows[0];
  if (!row) throw new Error("Company plan row is missing.");
  return { plan: row.plan, lastEventAt: Number(row.plan_changed_event_at) };
}

async function applyCheckoutCompleted(
  client: Client,
  input: EventIdentity & { sessionId: string; customerId: string | null; subscriptionId: string | null },
): Promise<WebhookOutcome> {
  if (!(await claimEvent(client, input))) return "duplicate";
  const current = await lockCompanyPlan(client, input.orgId);
  if (input.created < current.lastEventAt) return "stale";

  // The plan comes from the Checkout session row this server recorded, which
  // forced RLS scopes to this company. Nothing from Stripe metadata is read.
  const session = await client.query<{ plan: string }>(
    "SELECT plan FROM billing_checkout_sessions WHERE stripe_session_id = $1",
    [input.sessionId],
  );
  const plan = session.rows[0]?.plan;
  if (!plan) return "ignored";

  await client.query(
    "UPDATE company_plans SET plan = $2, " +
      "stripe_customer_id = COALESCE($3, stripe_customer_id), " +
      "stripe_subscription_id = COALESCE($4, stripe_subscription_id), " +
      "plan_changed_event_at = $5, plan_changed_at = now(), updated_at = now() " +
      "WHERE org_id = $1",
    [input.orgId, plan, input.customerId, input.subscriptionId, input.created],
  );
  await client.query(
    "UPDATE billing_checkout_sessions SET completed_at = now() WHERE stripe_session_id = $1",
    [input.sessionId],
  );
  return "applied";
}

async function applySubscriptionChanged(
  client: Client,
  input: EventIdentity & { subscriptionId: string; downgrade: boolean },
): Promise<WebhookOutcome> {
  if (!(await claimEvent(client, input))) return "duplicate";
  const current = await lockCompanyPlan(client, input.orgId);
  if (input.created < current.lastEventAt) return "stale";
  if (!input.downgrade) return "noted";

  const res = await client.query(
    "UPDATE company_plans SET plan = 'free', stripe_subscription_id = NULL, " +
      "plan_changed_event_at = $2, plan_changed_at = now(), updated_at = now() " +
      "WHERE org_id = $1 AND stripe_subscription_id = $3",
    [input.orgId, input.created, input.subscriptionId],
  );
  return (res.rowCount ?? 0) > 0 ? "applied" : "ignored";
}

/**
 * Stripe webhook handler: POST /stripe/webhook.
 *
 * There is no signed-in user here. The signature is verified on the raw body
 * before parsing, the company is found from the stored Stripe ID through one
 * narrow lookup, and the tenant is set with the step 6 helper (forTenant)
 * before the plan or event table is touched.
 */
export async function handleStripeWebhook(request: Request, env: BillingEnv): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");
  const valid = await verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET ?? "");
  if (!valid) {
    console.warn("Stripe webhook signature check failed");
    return jsonResponse({ error: "invalid_signature" }, 400);
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const eventId = optionalString(event.id);
  const eventType = optionalString(event.type);
  const created = typeof event.created === "number" && Number.isFinite(event.created) ? Math.trunc(event.created) : NaN;
  const object = event.data?.object;
  if (!eventId || !eventType || !Number.isFinite(created) || !object || typeof object !== "object") {
    return jsonResponse({ error: "invalid_event" }, 400);
  }

  const connectionString = env.HYPERDRIVE.connectionString;

  try {
    if (eventType === "checkout.session.completed" || eventType === "checkout.session.async_payment_succeeded") {
      const sessionId = optionalString(object.id);
      if (!sessionId) return jsonResponse({ received: true, result: "ignored" });
      const orgId = await lookupSessionOrg(env, sessionId);
      if (!orgId) return jsonResponse({ received: true, result: "ignored" });
      const result = await forTenant(connectionString, { orgId }, (client) =>
        applyCheckoutCompleted(client, {
          eventId,
          eventType,
          created,
          orgId,
          sessionId,
          customerId: optionalString(object.customer),
          subscriptionId: optionalString(object.subscription),
        }),
      );
      return jsonResponse({ received: true, result });
    }

    if (eventType === "customer.subscription.updated" || eventType === "customer.subscription.deleted") {
      const subscriptionId = optionalString(object.id);
      if (!subscriptionId) return jsonResponse({ received: true, result: "ignored" });
      const orgId = await lookupSubscriptionOrg(env, subscriptionId);
      if (!orgId) return jsonResponse({ received: true, result: "ignored" });
      const status = optionalString(object.status) ?? "";
      const downgrade =
        eventType === "customer.subscription.deleted" ||
        status === "canceled" ||
        status === "unpaid" ||
        status === "incomplete_expired";
      const result = await forTenant(connectionString, { orgId }, (client) =>
        applySubscriptionChanged(client, { eventId, eventType, created, orgId, subscriptionId, downgrade }),
      );
      return jsonResponse({ received: true, result });
    }

    return jsonResponse({ received: true, result: "ignored" });
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : "unknown";
    console.error("Stripe webhook processing failed", code);
    // A non-2xx response makes Stripe retry the same event later.
    return jsonResponse({ error: "webhook_failed" }, 500);
  }
}

export type PlanLimits = {
  toolCalls: number;
  semanticSearches: number;
  jobs: number;
  seats: number;
};

export type PlanUpgrade = {
  plan: PaidPlanId;
  priceCents: number;
};

export type CompanyPlan = {
  plan: PlanId;
  priceCents: number;
  limits: PlanLimits;
  upgrade: PlanUpgrade | null;
  /** True when the plan was read from Neon; false when the Free fallback was used. */
  loaded: boolean;
};

/**
 * Limits used when the billing tables cannot be read. They are the Free plan's
 * limits, the most restrictive ones, so a database problem never raises a
 * company's limits.
 */
export const FREE_FALLBACK_PLAN: CompanyPlan = {
  plan: "free",
  priceCents: 0,
  limits: { toolCalls: 500, semanticSearches: 50, jobs: 3, seats: 1 },
  upgrade: { plan: "pro", priceCents: 2900 },
  loaded: false,
};

type PlanRow = {
  plan: PlanId;
  price_cents: number;
  seat_limit: number;
  monthly_tool_calls: number;
  monthly_semantic_searches: number;
  monthly_jobs: number;
};

/** Plan order, lowest first. */
const PLAN_RANK: Record<PlanId, number> = { free: 0, pro: 1, team: 2 };

/**
 * True when the current plan still covers the plan a queued job was started
 * on. A cancellation or downgrade makes this false, so the job stops at its
 * next run-time check instead of finishing on a plan the company no longer
 * has.
 */
export function planStillCovers(startedPlan: PlanId, currentPlan: PlanId): boolean {
  return PLAN_RANK[currentPlan] >= PLAN_RANK[startedPlan];
}

/**
 * Read the company's current plan and limits. Throws when the tables cannot be
 * read, so queued work retries its run-time check instead of guessing.
 */
export async function readCompanyPlan(
  env: { HYPERDRIVE: Hyperdrive },
  tenant: { orgId: string },
): Promise<CompanyPlan> {
  return forTenant(env.HYPERDRIVE.connectionString, { orgId: tenant.orgId }, async (client) => {
    const company = await client.query<{ plan: PlanId }>(
      "SELECT plan FROM company_plans WHERE org_id = $1",
      [tenant.orgId],
    );
    const plan: PlanId = company.rows[0]?.plan ?? "free";
    const limitResult = await client.query<PlanRow>(
      "SELECT plan, price_cents, seat_limit, monthly_tool_calls, monthly_semantic_searches, monthly_jobs " +
        "FROM billing_plans WHERE plan = $1",
      [plan],
    );
    const row = limitResult.rows[0];
    if (!row) return { ...FREE_FALLBACK_PLAN, upgrade: null };

    const nextPlan: PaidPlanId | null = plan === "free" ? "pro" : plan === "pro" ? "team" : null;
    let upgrade: PlanUpgrade | null = null;
    if (nextPlan) {
      const nextResult = await client.query<{ plan: PaidPlanId; price_cents: number }>(
        "SELECT plan, price_cents FROM billing_plans WHERE plan = $1",
        [nextPlan],
      );
      const next = nextResult.rows[0];
      if (next) {
        upgrade = { plan: next.plan, priceCents: Number(next.price_cents) };
      }
    }

    return {
      plan,
      priceCents: Number(row.price_cents),
      limits: {
        toolCalls: Number(row.monthly_tool_calls),
        semanticSearches: Number(row.monthly_semantic_searches),
        jobs: Number(row.monthly_jobs),
        seats: Number(row.seat_limit),
      },
      upgrade,
      loaded: true,
    };
  });
}

/**
 * Read the signed-in company's plan, its monthly limits and the next plan to
 * upgrade to. Runs at the start of every tool call. The billing tables live in
 * the shared database behind HYPERDRIVE. If they cannot be read, the Free
 * limits apply.
 */
export async function loadCompanyPlan(
  env: { HYPERDRIVE: Hyperdrive },
  tenant: { orgId: string },
): Promise<CompanyPlan> {
  try {
    return await readCompanyPlan(env, tenant);
  } catch {
    // Do not log driver messages: PostgreSQL errors can include SQL values.
    return { ...FREE_FALLBACK_PLAN };
  }
}
