import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TENANT_A, mcpFetch, IncomingRequest } from "./helpers";

// Override TENANT_A usage: define local companies.
const COMPANY_A = { userId: "user-a", orgId: "org-a", role: "admin", tier: "shared" as const, email: "a@acme.example" };
const COMPANY_B = { userId: "user-b", orgId: "org-b", role: "admin", tier: "shared" as const, email: "b@beta.example" };

const taskOrg = { value: "org-a" };
const rows = new Map<string, { report_id: string; status: string; current_step: string | null; summary: unknown; error: string | null }>();

vi.mock("../src/database", () => ({
  forTenantEnv: async (_env: unknown, tenant: { orgId: string }, work: (client: unknown) => Promise<unknown>) => {
    const client = {
      async query(sql: string, params: unknown[] = []) {
        const text = sql.replace(/\s+/g, " ").trim();
        if (text.startsWith("SELECT report_id, status, current_step, summary, error FROM reports")) {
          const [orgId, runId] = params as [string, string];
          if (orgId !== taskOrg.value) return { rows: [], rowCount: 0 };
          const row = rows.get(runId);
          return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    return work(client);
  },
}));

interface RpcPayload {
  result?: { taskId?: string; status?: string; content?: Array<{ text: string }>; isError?: boolean; error?: { message?: string } };
  error?: { code?: number; message?: string };
}

async function rpc(method: string, params: Record<string, unknown>, tenant: typeof COMPANY_A, id: number): Promise<RpcPayload> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const response = await mcpFetch(request, tenant as any);
  const text = await response.text();
  const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
  if (!dataLine) return {};
  return JSON.parse(dataLine.slice("data:".length).trim()) as RpcPayload;
}

async function callTool(name: string, args: Record<string, unknown>, tenant: typeof COMPANY_A, id: number) {
  return rpc("tools/call", { name, arguments: args }, tenant, id);
}

beforeAll(async () => {
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text, created_at integer);",
  );
});

describe("tasks: cross-tenant refusal", () => {
  it("a task id from another company is refused by tasks/get", async () => {
    const started = await callTool("start_sales_report", {}, COMPANY_A, 1);
    const taskId = started.result?.taskId as string;
    expect(taskId).toBeTruthy();
    rows.set(taskId, { report_id: `report-${taskId}`, status: "running", current_step: "read-orders", summary: null, error: null });

    const foreign = await rpc("tasks/get", { taskId }, COMPANY_B, 2);
    expect(foreign.error).toBeDefined();
  });

  it("a task id from another company is refused by tasks/cancel", async () => {
    const started = await callTool("start_sales_report", {}, COMPANY_A, 3);
    const taskId = started.result?.taskId as string;
    rows.set(taskId, { report_id: `report-${taskId}`, status: "running", current_step: "read-orders", summary: null, error: null });

    const foreign = await rpc("tasks/cancel", { taskId }, COMPANY_B, 4);
    expect(foreign.error).toBeDefined();
  });
});

describe("get_report_status: unknown run ID", () => {
  it("returns a clear not-found message, not a database error", async () => {
    const result = await callTool("get_report_status", { runId: "r-7" }, COMPANY_A, 30);
    const text = result.result?.content?.[0]?.text ?? "";
    expect(text).toBe("No report run with that ID was found in your company.");
    expect(result.result?.isError).toBeUndefined();
  });
});

describe("tasks: cancel terminates the run", () => {
  it("cancelling a task terminates its workflow run", async () => {
    const started = await callTool("start_sales_report", {}, COMPANY_A, 5);
    const taskId = started.result?.taskId as string;
    rows.set(taskId, { report_id: `report-${taskId}`, status: "running", current_step: "read-orders", summary: null, error: null });

    const cancelled = await rpc("tasks/cancel", { taskId }, COMPANY_A, 6);
    expect(cancelled.error).toBeUndefined();

    // give the runtime a moment
    await new Promise((r) => setTimeout(r, 500));

    const status = await rpc("tasks/get", { taskId }, COMPANY_A, 7);
    // status should be cancelled (or error not found). Accept cancelled.
    expect(status.result?.status === "cancelled" || status.error !== undefined).toBe(true);
  });
});

describe("tasks: authority at run time", () => {
  it("cancels the task when the starter is no longer a member", async () => {
    const started = await callTool("start_sales_report", {}, COMPANY_A, 20);
    const taskId = started.result?.taskId as string;
    expect(taskId).toBeTruthy();
    rows.set(taskId, { report_id: `report-${taskId}`, status: "awaiting_approval", current_step: "publish", summary: null, error: null });

    await env.DB.prepare("DELETE FROM member WHERE organization_id = ?1 AND user_id = ?2")
      .bind(COMPANY_A.orgId, COMPANY_A.userId).run();
    await env.DB.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind("m-a", COMPANY_A.orgId, COMPANY_A.userId, "admin", 1).run();

    const ok = await rpc("tasks/update", { taskId, inputResponses: { "approve-report": { approved: true } } }, COMPANY_A, 21);
    expect(ok.error).toBeUndefined();

    await env.DB.prepare("DELETE FROM member WHERE organization_id = ?1 AND user_id = ?2")
      .bind(COMPANY_A.orgId, COMPANY_A.userId).run();

    rows.set(taskId, { report_id: `report-${taskId}`, status: "awaiting_approval", current_step: "publish", summary: null, error: null });

    const cancelled = await rpc("tasks/update", { taskId, inputResponses: { "approve-report": { approved: true } } }, COMPANY_A, 22);
    expect(cancelled.error).toBeDefined();
  });
});
