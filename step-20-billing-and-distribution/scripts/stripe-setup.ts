/**
 * Create the Stripe test-mode products, monthly prices and the webhook endpoint
 * for this Worker, then store the price IDs in the billing_plans table. The
 * server creates a Checkout Session per company from these price IDs, so no
 * Payment Links are needed and the script needs no Payment Links permission.
 *
 * Run from the step folder with a test-mode secret key in .dev.vars (or in the
 * environment):
 *   npm run stripe:setup
 * For the production Worker and branch:
 *   APP_URL=https://learn-mcp-step-20.osqazi.workers.dev DATABASE_URL=<prod-branch-url> npm run stripe:setup
 *
 * The script never accepts a live key, never prints the secret key, and can be
 * run again safely: products, prices and links already stored are reused.
 */
import { pathToFileURL } from "node:url";
import { withDatabase } from "../src/database";
import { readLocalSetting, requireLocalSetting } from "./database-url";

const STRIPE_API = "https://api.stripe.com/v1";
const WEBHOOK_PATH = "/stripe/webhook";
const DEFAULT_APP_URL = "https://learn-mcp-step-20-development.osqazi.workers.dev";

const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];

const PLANS = [
  {
    plan: "pro",
    name: "Stockroom Pro",
    description: "Stockroom Pro: 5 seats, 10,000 tool calls, 1,000 semantic searches and 50 background jobs a month.",
    priceCents: 2900,
    lookupKey: "stockroom_pro_monthly",
  },
  {
    plan: "team",
    name: "Stockroom Team",
    description: "Stockroom Team: 25 seats, 50,000 tool calls, 5,000 semantic searches and 300 background jobs a month.",
    priceCents: 9900,
    lookupKey: "stockroom_team_monthly",
  },
] as const;

interface StripeProduct {
  id: string;
  name: string;
  metadata?: Record<string, string>;
}

interface StripePrice {
  id: string;
  lookup_key?: string | null;
}

interface StripeWebhookEndpoint {
  id: string;
  url: string;
  secret?: string;
}

interface StripeList<T> {
  data: T[];
}

class StripeSetupError extends Error {}

async function stripe<T>(
  key: string,
  method: "GET" | "POST",
  path: string,
  params?: URLSearchParams,
): Promise<T> {
  const response = await fetch(`${STRIPE_API}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: params?.toString(),
  });
  const data = (await response.json().catch(() => null)) as
    | (T & { error?: { code?: string; message?: string } })
    | null;
  if (!response.ok) {
    const reason = data?.error?.code ?? data?.error?.message ?? "request failed";
    throw new StripeSetupError(`Stripe ${method} ${path} failed (${response.status}): ${reason}`);
  }
  if (!data) throw new StripeSetupError(`Stripe ${method} ${path} returned no body.`);
  return data;
}

async function main(): Promise<void> {
  const [key, databaseUrl] = await Promise.all([
    requireLocalSetting("STRIPE_SECRET_KEY"),
    requireLocalSetting("DATABASE_URL"),
  ]);
  if (!/^(sk|rk)_test_/u.test(key)) {
    throw new StripeSetupError("Use a Stripe test-mode secret key (sk_test_...). Live keys are not allowed.");
  }

  const appUrl = ((await readLocalSetting("APP_URL")) ?? DEFAULT_APP_URL).replace(/\/+$/u, "");
  const webhookUrl = `${appUrl}${WEBHOOK_PATH}`;

  const products = await stripe<StripeList<StripeProduct>>(key, "GET", "products?limit=100&active=true");

  for (const plan of PLANS) {
    let product =
      products.data.find((item) => item.metadata?.app === "stockroom" && item.metadata?.plan === plan.plan) ??
      products.data.find((item) => item.name === plan.name);
    if (!product) {
      const params = new URLSearchParams();
      params.set("name", plan.name);
      params.set("description", plan.description);
      params.set("metadata[app]", "stockroom");
      params.set("metadata[plan]", plan.plan);
      product = await stripe<StripeProduct>(key, "POST", "products", params);
    }

    const priceList = await stripe<StripeList<StripePrice>>(
      key,
      "GET",
      `prices?lookup_keys[]=${encodeURIComponent(plan.lookupKey)}&active=true`,
    );
    let price = priceList.data.find((item) => item.lookup_key === plan.lookupKey);
    if (!price) {
      const params = new URLSearchParams();
      params.set("product", product.id);
      params.set("currency", "usd");
      params.set("unit_amount", String(plan.priceCents));
      params.set("recurring[interval]", "month");
      params.set("lookup_key", plan.lookupKey);
      params.set("metadata[app]", "stockroom");
      params.set("metadata[plan]", plan.plan);
      price = await stripe<StripePrice>(key, "POST", "prices", params);
    }

    await withDatabase(databaseUrl, async (client) => {
      await client.query(
        "UPDATE billing_plans SET stripe_price_id = $2, updated_at = now() WHERE plan = $1",
        [plan.plan, price.id],
      );
    });

    console.log(
      `${plan.plan}: product ${product.id}, price ${price.id} ($${(plan.priceCents / 100).toFixed(2)}/month)`,
    );
  }

  const endpoints = await stripe<StripeList<StripeWebhookEndpoint>>(key, "GET", "webhook_endpoints?limit=100");
  const existing = endpoints.data.find((endpoint) => endpoint.url === webhookUrl);
  if (existing) {
    console.log(
      `Webhook endpoint for ${webhookUrl} already exists (${existing.id}). Its signing secret is shown only when it is created: copy it from the Stripe Dashboard (Developers > Webhooks), or delete the endpoint there and run this script again.`,
    );
  } else {
    const params = new URLSearchParams();
    params.set("url", webhookUrl);
    params.set("description", "Stockroom billing webhook");
    WEBHOOK_EVENTS.forEach((name, index) => params.set(`enabled_events[${index}]`, name));
    const created = await stripe<StripeWebhookEndpoint>(key, "POST", "webhook_endpoints", params);
    console.log(`Webhook endpoint created for ${webhookUrl} (${created.id}).`);
    if (created.secret) {
      console.log(`Signing secret (set it as STRIPE_WEBHOOK_SECRET; shown only once): ${created.secret}`);
    }
  }
  console.log("Stripe test-mode setup finished.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    if (error instanceof StripeSetupError) console.error(error.message);
    else {
      const code =
        typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "string"
          ? (error as { code: string }).code
          : "unknown";
      console.error("Stripe setup failed", code);
    }
    process.exitCode = 1;
  });
}
