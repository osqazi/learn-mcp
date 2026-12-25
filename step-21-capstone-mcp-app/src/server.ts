import { McpServer, inputRequired, inputResponse, type ServerNotifier } from "@modelcontextprotocol/server";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { widgetHtml, widgetVersion } from "./generated/widget-html";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { forTenantEnv } from "./database";
import { withSpan } from "./observability";
import type { Tenant } from "./tenant";
import { tenantKey } from "./tenant";
import { userState, type Draft } from "./user-state";
import { createCompanyCheckoutSession, loadCompanyPlan, type CompanyPlan } from "./billing";
import { companyUsage, usageMonth, usageResetsAt, type UsageMetric } from "./company-usage";
import { confirmAction, confirmationTokenField, requestStateMatches, sealConfirmation, supportsUrlElicitation, verifyRequestState, type ConfirmationPayload } from "./confirm";
import { registerInventoryTools } from "./inventory-tools";
import { ResourceTemplate } from "@modelcontextprotocol/server";
import weeklyReorderReviewMd from "./skills/weekly-reorder-review/SKILL.md?raw";
import { SkillsExtension, skillEntry, type Skill, type SkillSource } from "@modelcontextprotocol/server/ext/skills";

const SERVER_INFO = { name: "learn-mcp-step-21", version: "0.1.0" } as const;
const TASKS_EXT = "io.modelcontextprotocol/tasks";
const emptyOutput = z.object({});

const sharedSkillEntryPromise = skillEntry("weekly-reorder-review", { "SKILL.md": weeklyReorderReviewMd });

function requireTenant(authInfo: unknown): Tenant {
  const tenant = (authInfo as { tenant?: Tenant } | undefined)?.tenant;
  if (!tenant?.orgId || !tenant?.userId || !tenant?.role) {
    throw new Error("Missing verified tenant. The /mcp route must authenticate before tools run.");
  }
  return tenant;
}

function databaseError(error: unknown): { content: [{ type: "text"; text: string }]; isError: true } {
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown";
  console.error("Database request failed", code);
  return {
    content: [{ type: "text", text: "The database request failed. Check the connection and try again." }],
    isError: true,
  };
}

export function createServer(_notifier?: ServerNotifier, authInfo?: unknown): McpServer {
  const tenant = requireTenant(authInfo);
  const listingMode = (authInfo as { listingMode?: string } | undefined)?.listingMode === "chatgpt" ? "chatgpt" : "full";
  const chatgptListing = listingMode === "chatgpt";
  const server = new McpServer(
    SERVER_INFO,
    {
      capabilities: { logging: {}, resources: {}, extensions: { [TASKS_EXT]: {} } },
      requestState: { verify: verifyRequestState },
      instructions:
        "Stockroom Inventory: an AI-native inventory and purchasing app for the signed-in company. The company comes only from the verified token and is rechecked on every request. Inventory tools are added in the coming steps. Use get_my_plan to see the company's plan and usage.",
    },
  );

  const widgetUris: Record<string, string> = {};
  const legacyWidgetUris: Record<string, string> = {};
  for (const name of Object.keys(widgetHtml)) {
    const version = (widgetVersion as Record<string, string>)[name] ?? "v1";
    legacyWidgetUris[name] = `ui://${name}/view.html`;
    widgetUris[name] = `ui://${name}/view-${version}.html`;
  }

  const originalRegisterTool = server.registerTool.bind(server);
  (server as any).registerTool = (name: string, config: any, handler: any) => {
    const wrapped = async (args: any, extra: any) => {
      const start = Date.now();
      let result = "ok";
      let errorType: string | null = null;
      return withSpan(`tool.${name}`, { tool: name, userId: tenant.userId, orgId: tenant.orgId }, async () => {
        try {
          if (!PLAN_CHECK_EXEMPT.has(name)) {
            const blocked = await planGate(name);
            if (blocked) {
              result = "limit";
              return blocked;
            }
          }
          const r = await handler(args, extra);
          if (r && (r as { isError?: boolean }).isError) result = "error";
          return r;
        } catch (err) {
          result = "exception";
          errorType = err instanceof Error ? err.constructor.name : typeof err;
          throw err;
        } finally {
          console.log(JSON.stringify({
            event: "tool_call",
            tool: name,
            userId: tenant.userId,
            orgId: tenant.orgId,
            durationMs: Date.now() - start,
            result,
            errorType,
            ts: new Date().toISOString(),
          }));
        }
      });
    };
    return originalRegisterTool(name, config, wrapped);
  };

  async function rateLimitError(): Promise<{ content: [{ type: "text"; text: string }]; isError: true } | null> {
    const decision = await userState(env, tenant).noteWrite();
    if (decision.allowed) return null;
    const wait = decision.retryInSeconds;
    const at = new Date(decision.retryAt).toISOString().replace(".000Z", "Z");
    return {
      content: [{
        type: "text",
        text:
          `Too many write calls: the limit is ${decision.limit} write calls per user per minute. ` +
          "This call was not run, so nothing changed; this is a temporary limit, not a data error. " +
          `Try again in ${wait} second${wait === 1 ? "" : "s"} (at ${at}) and reuse the same input.`,
      }],
      isError: true,
    };
  }

  const PLAN_CHECK_EXEMPT = new Set(["get_my_plan", "upgrade_plan"]);

  async function planGate(name: string): Promise<{ content: [{ type: "text"; text: string }]; isError: true } | null> {
    const plan = await loadCompanyPlan(env, tenant);
    const increments: Partial<Record<UsageMetric, number>> = { toolCalls: 1 };
    const decision = await companyUsage(env, tenant).admit({
      month: usageMonth(),
      limits: { toolCalls: plan.limits.toolCalls, semanticSearches: plan.limits.semanticSearches, jobs: plan.limits.jobs },
      increments,
      checkOnly: [],
    });
    if (decision.allowed) return null;
    const label = decision.deniedMetric === "semanticSearches" ? "semantic searches" : decision.deniedMetric === "jobs" ? "background jobs" : "tool calls";
    return {
      content: [{
        type: "text",
        text:
          `Monthly limit reached: your plan includes ${decision.limit} ${label} a month, and all ${decision.limit} are used. ` +
          "This call was not run, so nothing changed; this is a plan limit, not a data error. " +
          `The limit resets at ${decision.resetsAt}.`,
      }],
      isError: true,
    };
  }

  // --- Plan tools (billing extra) ---
  const planSummarySchema = z.object({
    plan: z.enum(["free", "pro", "team"]),
    planName: z.string(),
    priceCents: z.number().int(),
    limits: z.object({
      toolCalls: z.number().int(),
      semanticSearches: z.number().int(),
      jobs: z.number().int(),
      seats: z.number().int(),
    }),
    usage: z.object({
      month: z.string(),
      toolCalls: z.number().int(),
      semanticSearches: z.number().int(),
      jobs: z.number().int(),
    }),
    resetsAt: z.string(),
    upgrade: z.object({
      plan: z.enum(["pro", "team"]),
      priceCents: z.number().int(),
      checkoutUrl: z.string().nullable(),
    }).nullable(),
    showUpgrade: z.boolean(),
  });

  async function readPlanSummary() {
    const plan = await loadCompanyPlan(env, tenant);
    const month = usageMonth();
    const counts = await companyUsage(env, tenant).getUsage(month);
    const planName = plan.plan === "free" ? "Free" : plan.plan === "pro" ? "Pro" : "Team";
    return {
      plan: plan.plan,
      planName,
      priceCents: plan.priceCents,
      limits: {
        toolCalls: plan.limits.toolCalls,
        semanticSearches: plan.limits.semanticSearches,
        jobs: plan.limits.jobs,
        seats: plan.limits.seats,
      },
      usage: { month, ...counts },
      resetsAt: usageResetsAt(month),
      upgrade: null,
      showUpgrade: false,
    };
  }

  server.registerTool(
    "get_my_plan",
    {
      title: "Show the company's plan and usage",
      description: "Show the signed-in company's current plan, this month's usage against its monthly limits, and when the counts reset. Never blocked by plan limits and never counts as a call. Never pass a company or user ID.",
      inputSchema: emptyOutput,
      outputSchema: planSummarySchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: widgetUris["plan-usage"] } },
    },
    async () => {
      try {
        const summary = await readPlanSummary();
        return {
          content: [{ type: "text", text: `Plan: ${summary.planName}. This month (${summary.usage.month}): ${summary.usage.toolCalls} of ${summary.limits.toolCalls} tool calls. Limits reset at ${summary.resetsAt}.` }],
          structuredContent: summary,
        };
      } catch (error) {
        return databaseError(error);
      }
    },
  );

  // Register widgets as resources (generic).
  for (const name of Object.keys(widgetHtml)) {
    const uri = widgetUris[name];
    const legacyUri = legacyWidgetUris[name];
    const html = (widgetHtml as Record<string, string>)[name];
    const register = (targetUri: string) => {
      registerAppResource(server, targetUri, targetUri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
        contents: [{ uri: targetUri, mimeType: RESOURCE_MIME_TYPE, text: html }],
      }));
    };
    register(uri);
    if (legacyUri && legacyUri !== uri) register(legacyUri);
  }

  registerInventoryTools(server, tenant, env, widgetUris);

  // --- Extra 4: Workflow for PO approval ---
  server.registerTool(
    "start_po_approval",
    {
      title: "Start a purchase-order approval workflow",
      description: "Start a durable workflow that approves a purchase order and waits for delivery. Scoped to the signed-in company. Never pass a company or user ID.",
      inputSchema: z.object({ poId: z.string().trim().min(1) }),
      outputSchema: z.object({ runId: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ poId }: any) => {
      try {
        const instance = await (env as any).PO_APPROVAL.create({ params: { orgId: tenant.orgId, userId: tenant.userId, role: tenant.role, poId } });
        return { content: [{ type: "text", text: `Started approval workflow ${instance.id}.` }], structuredContent: { runId: instance.id } };
      } catch (e) { return databaseError(e); }
    },
  );

  server.registerTool(
    "get_po_approval_status",
    {
      title: "Get PO approval workflow status",
      description: "Check the status of a purchase-order approval workflow. Scoped to the signed-in company. Never pass a company or user ID.",
      inputSchema: z.object({ runId: z.string().trim().min(1) }),
      outputSchema: z.object({ status: z.any() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ runId }: any) => {
      try {
        const instance = await (env as any).PO_APPROVAL.get(runId);
        const status = await instance.status();
        return { content: [{ type: "text", text: JSON.stringify(status) }], structuredContent: { status } };
      } catch (e) {
        // Workflows rejects an unknown run ID here. Return a clear not-found error
        // instead of the database error, because this tool never touches Neon.
        const detail = e instanceof Error ? e.message : "";
        const notFound = /not.?found|no instance|does not exist/i.test(detail);
        console.error("Workflow status lookup failed", detail);
        return {
          content: [{ type: "text", text: notFound ? `Workflow run ${runId} was not found. Check the run ID and try again.` : "Could not read the workflow status. Check the run ID and try again." }],
          isError: true,
        };
      }
    },
  );

  // --- Extra 1: reference data + starter prompts ---
  server.registerResource(
    "supplier-terms",
    new ResourceTemplate("stockroom://reference/supplier-terms", { list: undefined }),
    { title: "Supplier terms", description: "Reference list of the signed-in company's suppliers and terms.", mimeType: "application/json" },
    async () => {
      const suppliers = await forTenantEnv(env, tenant, (c: any) => (async () => {
        const r = await c.query("SELECT supplier_id, name, terms FROM suppliers WHERE org_id = $1", [tenant.orgId]);
        return r.rows;
      })());
      return { contents: [{ uri: "stockroom://reference/supplier-terms", mimeType: "application/json", text: JSON.stringify(suppliers) }] };
    },
  );

  server.registerPrompt(
    "weekly_stock_check",
    { title: "Weekly stock check", description: "Starter prompt for a weekly stock check of the signed-in company." },
    async () => ({
      messages: [{ role: "user", content: { type: "text", text: "Run a weekly stock check for my company: list low-stock items, show the stock table and KPI dashboard, and propose reorders." } }],
    }),
  );

  // --- Extra 5: Skills over MCP (shared skill) ---
  const source: SkillSource = {
    async list() {
      const skills: Skill[] = [];
      try { skills.push(await sharedSkillEntryPromise); } catch { /* skip */ }
      return { skills };
    },
    async get(uri) {
      try {
        const shared = await sharedSkillEntryPromise;
        if (shared.uri === uri) return shared;
      } catch { /* ignore */ }
      return undefined;
    },
    async read(uri) {
      try {
        const shared = await sharedSkillEntryPromise;
        if (Array.isArray(shared.resources) && shared.resources.some((r) => r.uri === uri)) {
          return { text: weeklyReorderReviewMd, mimeType: "text/markdown" };
        }
      } catch { /* ignore */ }
      return undefined;
    },
  };
  const skillsExtension = new SkillsExtension({ source, cacheHint: { ttlMs: 300000, cacheScope: "private" } });
  skillsExtension.attach(server);

  return server;
}
