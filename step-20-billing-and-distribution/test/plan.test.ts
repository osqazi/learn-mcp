import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { companyUsage, usageMonth, usageResetsAt } from "../src/company-usage";
import { createCompanyCheckoutSession } from "../src/billing";
import { mcpFetch, IncomingRequest } from "./helpers";

type PlanName = "free" | "pro" | "team";

type PlanRow = {
  plan: PlanName;
  price_cents: number;
  seat_limit: number;
  monthly_tool_calls: number;
  monthly_semantic_searches: number;
  monthly_jobs: number;
};

const TEST_PLANS: Record<PlanName, PlanRow> = {
  free: {
    plan: "free",
    price_cents: 0,
    seat_limit: 1,
    monthly_tool_calls: 4,
    monthly_semantic_searches: 2,
    monthly_jobs: 3,
  },
  pro: {
    plan: "pro",
    price_cents: 2900,
    seat_limit: 5,
    monthly_tool_calls: 10000,
    monthly_semantic_searches: 1000,
    monthly_jobs: 50,
  },
  team: {
    plan: "team",
    price_cents: 9900,
    seat_limit: 25,
    monthly_tool_calls: 50000,
    monthly_semantic_searches: 5000,
    monthly_jobs: 300,
  },
};

const testState: { companyPlan: PlanName } = { companyPlan: "free" };
const CHECKOUT_URL = "https://checkout.stripe.test/session-plan-test";

function queryClient() {
  return {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();
      if (text.startsWith("SELECT plan FROM company_plans")) {
        return { rows: [{ plan: testState.companyPlan }], rowCount: 1 };
      }
      if (text.startsWith("SELECT plan, price_cents, seat_limit, monthly_tool_calls")) {
        const row = TEST_PLANS[params[0] as PlanName];
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (text.startsWith("SELECT plan, price_cents FROM billing_plans")) {
        const row = TEST_PLANS[params[0] as PlanName];
        return {
          rows: row ? [{ plan: row.plan, price_cents: row.price_cents }] : [],
          rowCount: row ? 1 : 0,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

vi.mock("../src/database", () => ({
  createDatabaseClient: () => {
    throw new Error("not used in plan tests");
  },
  tenantHyperdriveBinding: () => "HYPERDRIVE",
  tenantConnectionString: () => "postgresql://unused",
  withTenantTransaction: async (_client: unknown, _ctx: unknown, work: (client: unknown) => Promise<unknown>) =>
    work(queryClient()),
  forTenant: async (_conn: string, _tenant: unknown, work: (client: unknown) => Promise<unknown>) => work(queryClient()),
  forTenantEnv: async (_env: unknown, _tenant: unknown, work: (client: unknown) => Promise<unknown>) => work(queryClient()),
  withDatabase: async (_conn: string, work: (client: unknown) => Promise<unknown>) => work(queryClient()),
}));

vi.mock("../src/billing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/billing")>();
  return {
    ...actual,
    createCompanyCheckoutSession: vi.fn(async () => ({ sessionId: "cs_test_plan", url: CHECKOUT_URL })),
  };
});

function freshAdmin() {
  return {
    userId: "user-plan-admin",
    orgId: `org-plan-${crypto.randomUUID()}`,
    role: "admin",
    tier: "shared" as const,
    email: "plan@example.com",
  };
}

function parseRpc(text: string): any {
  const dataLine = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data:"));
  return JSON.parse(dataLine ? dataLine.slice("data:".length).trim() : text);
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  tenant: ReturnType<typeof freshAdmin>,
  options: {
    id?: number;
    capabilities?: Record<string, unknown>;
    requestState?: string;
    inputResponses?: Record<string, unknown>;
    listingMode?: "full" | "chatgpt";
  } = {},
): Promise<any> {
  const modern = options.capabilities !== undefined || options.requestState !== undefined;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const params: Record<string, unknown> = { name, arguments: args };
  if (modern) {
    headers["MCP-Protocol-Version"] = "2026-07-28";
    headers["Mcp-Method"] = "tools/call";
    headers["Mcp-Name"] = name;
    params._meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": options.capabilities ?? { elicitation: { form: {}, url: {} } },
    };
    if (options.requestState !== undefined) params.requestState = options.requestState;
    if (options.inputResponses !== undefined) params.inputResponses = options.inputResponses;
  }
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: options.id ?? 1, method: "tools/call", params }),
  });
  const response = await mcpFetch(request, tenant as any, options.listingMode ?? "full");
  expect(response.status).toBe(200);
  return parseRpc(await response.text());
}

beforeEach(() => {
  testState.companyPlan = "free";
  vi.clearAllMocks();
});

describe("billing: get_my_plan", () => {
  it("shows the plan, limits, this month's usage and the upgrade link", async () => {
    testState.companyPlan = "pro";
    const tenant = freshAdmin();
    const response = await callTool("get_my_plan", {}, tenant, { id: 100 });
    expect(response.result.isError).toBeFalsy();

    const summary = response.result.structuredContent;
    expect(summary.plan).toBe("pro");
    expect(summary.planName).toBe("Pro");
    expect(summary.priceCents).toBe(2900);
    expect(summary.limits.toolCalls).toBe(10000);
    expect(summary.limits.semanticSearches).toBe(1000);
    expect(summary.limits.jobs).toBe(50);
    expect(summary.usage.month).toBe(usageMonth());
    expect(summary.usage.toolCalls).toBe(0);
    expect(summary.resetsAt).toBe(usageResetsAt(usageMonth()));
    expect(summary.upgrade.plan).toBe("team");
    expect(summary.upgrade.checkoutUrl).toBe(CHECKOUT_URL);
    const text = String(response.result.content[0].text);
    expect(text).toContain(CHECKOUT_URL);
    expect(text.toLowerCase()).toContain("open this link outside the chat");
    // The link comes from a server-recorded Checkout Session for the next plan.
    expect(vi.mocked(createCompanyCheckoutSession)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createCompanyCheckoutSession).mock.calls[0]?.[2]).toBe("team");
  });

  it("publishes the plan-usage widget resource and has no payment fields", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 101, method: "tools/list", params: {} }),
    });
    const response = await mcpFetch(request, freshAdmin() as any);
    const payload = parseRpc(await response.text());
    const tools: any[] = payload.result.tools;

    const planTool = tools.find((tool) => tool.name === "get_my_plan");
    expect(planTool).toBeTruthy();
    expect(JSON.stringify(planTool)).toContain("ui://plan-usage/");

    const upgradeTool = tools.find((tool) => tool.name === "upgrade_plan");
    expect(JSON.stringify(upgradeTool.inputSchema)).not.toMatch(/card|cvc|cardNumber/i);
  });
});

describe("billing: plan check on every tool call", () => {
  it("refuses a call at the limit with a clear message and upgrade link, and get_my_plan still works", async () => {
    testState.companyPlan = "free";
    const tenant = freshAdmin();
    const month = usageMonth();
    await companyUsage(env as unknown as Cloudflare.Env, tenant as any).admit({
      month,
      limits: { toolCalls: TEST_PLANS.free.monthly_tool_calls, semanticSearches: 2, jobs: 3 },
      increments: { toolCalls: TEST_PLANS.free.monthly_tool_calls },
    });

    const denied = await callTool("whoami", {}, tenant, { id: 110 });
    expect(denied.result.isError).toBe(true);
    const message = String(denied.result.content[0].text);
    expect(message).toContain("Monthly limit reached");
    expect(message).toContain("free plan");
    expect(message).toContain("4 tool calls");
    expect(message).toContain("was not run");
    expect(message).toContain(CHECKOUT_URL);
    expect(message).toContain(usageResetsAt(month));
    expect(vi.mocked(createCompanyCheckoutSession)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createCompanyCheckoutSession).mock.calls[0]?.[2]).toBe("pro");

    const plan = await callTool("get_my_plan", {}, tenant, { id: 111 });
    expect(plan.result.isError).toBeFalsy();
    expect(plan.result.structuredContent.usage.toolCalls).toBe(TEST_PLANS.free.monthly_tool_calls);
  });

  it("gives a member no checkout link and does not create a Stripe session", async () => {
    testState.companyPlan = "free";
    const tenant = { ...freshAdmin(), role: "member" };
    const month = usageMonth();
    await companyUsage(env as unknown as Cloudflare.Env, tenant as any).admit({
      month,
      limits: { toolCalls: TEST_PLANS.free.monthly_tool_calls, semanticSearches: 2, jobs: 3 },
      increments: { toolCalls: TEST_PLANS.free.monthly_tool_calls },
    });

    const denied = await callTool("whoami", {}, tenant, { id: 115 });
    expect(denied.result.isError).toBe(true);
    const message = String(denied.result.content[0].text);
    expect(message).toContain("Monthly limit reached");
    expect(message).toContain("ask a company owner or admin to upgrade to the pro plan");
    expect(message).not.toContain(CHECKOUT_URL);
    expect(vi.mocked(createCompanyCheckoutSession)).not.toHaveBeenCalled();

    const plan = await callTool("get_my_plan", {}, tenant, { id: 116 });
    expect(plan.result.isError).toBeFalsy();
    expect(plan.result.structuredContent.upgrade.plan).toBe("pro");
    expect(plan.result.structuredContent.upgrade.checkoutUrl).toBeNull();
    expect(String(plan.result.content[0].text)).toContain("ask a company owner or admin");
    expect(vi.mocked(createCompanyCheckoutSession)).not.toHaveBeenCalled();
  });

  it("counts each allowed tool call against the company's monthly total", async () => {
    const tenant = freshAdmin();
    await callTool("whoami", {}, tenant, { id: 120 });
    await callTool("whoami", {}, tenant, { id: 121 });
    const plan = await callTool("get_my_plan", {}, tenant, { id: 122 });
    expect(plan.result.structuredContent.usage.toolCalls).toBe(2);
  });
});

describe("billing: upgrade from chat goes through URL-mode elicitation", () => {
  it("returns input_required with a URL elicitation and never changes the plan itself", async () => {
    const tenant = freshAdmin();
    const capabilities = { elicitation: { form: {}, url: {} } };
    const first = await callTool("upgrade_plan", { plan: "pro" }, tenant, { id: 130, capabilities });
    const input = first.result;
    expect(input.resultType).toBe("input_required");
    expect(input.inputRequests.upgrade.method).toBe("elicitation/create");
    expect(input.inputRequests.upgrade.params.mode).toBe("url");
    expect(input.inputRequests.upgrade.params.url).toBe(CHECKOUT_URL);
    expect(input.inputRequests.upgrade.params.requestedSchema).toBeUndefined();
    expect(typeof input.requestState).toBe("string");
    expect(vi.mocked(createCompanyCheckoutSession)).toHaveBeenCalledTimes(1);

    // The user accepts on Stripe's page; the retry still waits for the webhook.
    const retry = await callTool("upgrade_plan", { plan: "pro" }, tenant, {
      id: 131,
      capabilities,
      requestState: input.requestState,
      inputResponses: { upgrade: { action: "accept" } },
    });
    expect(retry.error).toBeUndefined();
    expect(retry.result.structuredContent.status).toBe("awaiting_confirmation");
    expect(String(retry.result.content[0].text)).toContain("webhook");
    expect(testState.companyPlan).toBe("free");
    // The retry did not create a second Checkout Session.
    expect(vi.mocked(createCompanyCheckoutSession)).toHaveBeenCalledTimes(1);

    // A declined URL elicitation cancels and changes nothing.
    const declined = await callTool("upgrade_plan", { plan: "pro" }, tenant, {
      id: 132,
      capabilities,
      requestState: input.requestState,
      inputResponses: { upgrade: { action: "decline" } },
    });
    expect(declined.result.structuredContent.status).toBe("cancelled");
    expect(testState.companyPlan).toBe("free");
  });

  it("uses the sealed requestState from step 16 and refuses a changed plan argument", async () => {
    const tenant = freshAdmin();
    const capabilities = { elicitation: { form: {}, url: {} } };
    const first = await callTool("upgrade_plan", { plan: "pro" }, tenant, { id: 140, capabilities });
    const state = first.result.requestState as string;

    // Change a character in the middle, not the last one: base64url can ignore
    // a change to the unused bits of the final character.
    const cut = Math.floor(state.length / 2);
    const tampered = `${state.slice(0, cut)}${state[cut] === "A" ? "B" : "A"}${state.slice(cut + 1)}`;
    const bad = await callTool("upgrade_plan", { plan: "pro" }, tenant, {
      id: 141,
      capabilities,
      requestState: tampered,
      inputResponses: { upgrade: { action: "accept" } },
    });
    expect(bad.error).toBeDefined();
    expect(String(bad.error.message)).toContain("Invalid or expired requestState");
  });

  it("keeps the plain Checkout link for clients without URL elicitation", async () => {
    const tenant = freshAdmin();
    const legacy = await callTool("upgrade_plan", { plan: "pro" }, tenant, { id: 150 });
    expect(legacy.result.resultType).not.toBe("input_required");
    expect(legacy.result.structuredContent.status).toBe("awaiting_payment");
    expect(legacy.result.structuredContent.checkoutUrl).toBe(CHECKOUT_URL);
    expect(String(legacy.result.content[0].text)).toContain(CHECKOUT_URL);

    const formOnly = await callTool("upgrade_plan", { plan: "pro" }, tenant, {
      id: 151,
      capabilities: { elicitation: { form: {} } },
    });
    expect(formOnly.result.structuredContent.checkoutUrl).toBe(CHECKOUT_URL);
  });
});

describe("billing: a large-share action confirms with a form and states its share", () => {
  it("asks before start_sales_report and states how much of the monthly job allowance it uses", async () => {
    testState.companyPlan = "free";
    const tenant = freshAdmin();
    const response = await callTool("start_sales_report", {}, tenant, {
      id: 160,
      capabilities: { elicitation: { form: {} } },
    });
    const input = response.result;
    expect(input.resultType).toBe("input_required");
    expect(input.inputRequests.confirm.method).toBe("elicitation/create");
    expect(input.inputRequests.confirm.params.mode).toBe("form");
    const message = String(input.inputRequests.confirm.params.message);
    expect(message).toContain("1 of the company's 3 background jobs");
    expect(message).toContain("33%");
    expect(message).toContain("REPORT");
    expect(typeof input.requestState).toBe("string");
  });
});

describe("billing: chatgpt listing mode hides commerce", () => {
  it("get_my_plan drops price, upgrade and checkout link and does not create a session", async () => {
    testState.companyPlan = "pro";
    const tenant = freshAdmin();
    const response = await callTool("get_my_plan", {}, tenant, { id: 200, listingMode: "chatgpt" });
    expect(response.result.isError).toBeFalsy();

    const summary = response.result.structuredContent;
    expect(summary.plan).toBe("pro");
    expect(summary.planName).toBe("Pro");
    expect(summary.priceCents).toBe(0);
    expect(summary.upgrade).toBeNull();
    expect(summary.showUpgrade).toBe(false);
    const text = String(response.result.content[0].text);
    expect(text).toContain("Plan: Pro.");
    expect(text).not.toContain("$");
    expect(text).not.toContain(CHECKOUT_URL);
    expect(text).not.toMatch(/upgrade/i);
    expect(vi.mocked(createCompanyCheckoutSession)).not.toHaveBeenCalled();
  });

  it("does not register upgrade_plan in chatgpt listing mode", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 201, method: "tools/list", params: {} }),
    });
    const response = await mcpFetch(request, freshAdmin() as any, "chatgpt");
    const payload = parseRpc(await response.text());
    const tools: any[] = payload.result.tools;
    expect(tools.find((tool) => tool.name === "upgrade_plan")).toBeUndefined();

    const planTool = tools.find((tool) => tool.name === "get_my_plan");
    expect(planTool).toBeTruthy();
    expect(planTool.description).not.toMatch(/upgrade/i);
  });

  it("limit error uses a neutral message with no upgrade link or checkout session", async () => {
    testState.companyPlan = "free";
    const tenant = freshAdmin();
    const month = usageMonth();
    await companyUsage(env as unknown as Cloudflare.Env, tenant as any).admit({
      month,
      limits: { toolCalls: TEST_PLANS.free.monthly_tool_calls, semanticSearches: 2, jobs: 3 },
      increments: { toolCalls: TEST_PLANS.free.monthly_tool_calls },
    });

    const denied = await callTool("whoami", {}, tenant, { id: 210, listingMode: "chatgpt" });
    expect(denied.result.isError).toBe(true);
    const message = String(denied.result.content[0].text);
    expect(message).toContain("Monthly limit reached");
    expect(message).toContain("your plan includes");
    expect(message).toContain("This feature is not available on the company's current plan");
    expect(message).toContain(usageResetsAt(month));
    expect(message).not.toContain(CHECKOUT_URL);
    expect(message).not.toMatch(/upgrade/i);
    expect(vi.mocked(createCompanyCheckoutSession)).not.toHaveBeenCalled();

    const plan = await callTool("get_my_plan", {}, tenant, { id: 211, listingMode: "chatgpt" });
    expect(plan.result.isError).toBeFalsy();
    expect(plan.result.structuredContent.priceCents).toBe(0);
    expect(plan.result.structuredContent.upgrade).toBeNull();
  });
});
