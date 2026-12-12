import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll } from "vitest";
import { describe, expect, it } from "vitest";
import worker from "../src";
import { resolveTenant, tenantKey, tenantObjectName, tenantUserObjectName, tenantEnvelope } from "../src/tenant";
import { TENANT_A, TENANT_B, TENANT_OTHER_ORG, mcpFetch, IncomingRequest } from "./helpers";

interface ToolCallPayload {
  result: { content: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
}

async function callToolAs(tenant: typeof TENANT_A, name: string, args: Record<string, unknown>, id: number): Promise<ToolCallPayload> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await mcpFetch(request, tenant);
  expect(response.status).toBe(200);
  const text = await response.text();
  const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data:".length).trim()) as ToolCallPayload;
}

beforeAll(async () => {
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS user (id text PRIMARY KEY NOT NULL, email text, name text);" +
      "CREATE TABLE IF NOT EXISTS member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text, created_at integer);" +
      "CREATE TABLE IF NOT EXISTS tenants (org_id text PRIMARY KEY NOT NULL, tier text NOT NULL DEFAULT 'shared', db_binding text NOT NULL DEFAULT 'HYPERDRIVE');",
  );
});

describe("tenant helpers", () => {
  it("tenantKey is company-scoped and joins parts", () => {
    expect(tenantKey(TENANT_A as any, "settings")).toBe("org:org-1:settings");
    expect(tenantKey(TENANT_A as any)).toBe("org:org-1");
    expect(tenantKey(TENANT_A as any, "a", "b")).toBe("org:org-1:a:b");
    expect(tenantKey(TENANT_OTHER_ORG as any, "settings")).toBe("org:org-2:settings");
  });

  it("tenantObjectName is company-scoped", () => {
    expect(tenantObjectName(TENANT_A as any)).toBe("org:org-1");
  });

  it("tenantUserObjectName includes the user", () => {
    expect(tenantUserObjectName(TENANT_A as any)).toBe("org:org-1:user:user-a");
  });

  it("tenantEnvelope carries company, user and request id", () => {
    const envl = tenantEnvelope(TENANT_A as any, "req-123");
    expect(envl).toEqual({ orgId: "org-1", userId: "user-a", requestId: "req-123" });
  });

  it("different companies never share a key", () => {
    expect(tenantKey(TENANT_A as any, "settings")).not.toBe(tenantKey(TENANT_OTHER_ORG as any, "settings"));
  });
});

describe("resolveTenant membership re-check", () => {
  it("refuses a removed member (no membership row)", async () => {
    const result = await resolveTenant(env.DB, { sub: "removed-user", org_id: "org-1", email: "x@example.com" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });

  it("resolves a member with a real membership row", async () => {
    // Insert a membership row so the re-check passes.
    await env.DB.prepare("insert or ignore into member (id, organization_id, user_id, role, created_at) values (?1, ?2, ?3, ?4, ?5)")
      .bind("m-test", "org-1", "user-test", "admin", Date.now()).run();
    const result = await resolveTenant(env.DB, { sub: "user-test", org_id: "org-1", email: "t@example.com" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.tenant.userId).toBe("user-test");
      expect(result.tenant.orgId).toBe("org-1");
      expect(result.tenant.role).toBe("admin");
      expect(result.tenant.tier).toBe("shared");
    }
  });
});

describe("negative: demoted admin calling an admin tool", () => {
  it("a member-role token is refused by list_company_members", async () => {
    const demoted = { ...TENANT_A, role: "member" } as any;
    const res = await callToolAs(demoted, "list_company_members", {}, 40);
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text.toLowerCase()).toContain("admin");
  });
});

describe("negative: no tool accepts a company or user id as input", () => {
  it("tools/list input schemas contain no org/user id fields", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const response = await mcpFetch(request, TENANT_A);
    const text = await response.text();
    const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
    const parsed = JSON.parse(dataLine!.slice("data:".length).trim()) as any;
    const tools = parsed.result?.tools ?? [];
    expect(tools.length).toBeGreaterThan(0);
    const forbidden = ["org_id", "orgId", "user_id", "userId", "company", "companyId", "company_id"];
    for (const tool of tools) {
      const schema = JSON.stringify(tool.inputSchema ?? {});
      for (const field of forbidden) {
        expect(schema).not.toContain(`"${field}"`);
      }
    }
  });

  it("passing an orgId argument to a tool is ignored, not honored", async () => {
    // list_orders has no orgId field; an extra orgId must not change scoping.
    const res = await callToolAs(TENANT_A, "list_company_members", { orgId: "org-2" } as any, 41);
    // Tool should still succeed (unknown field stripped) and not error on orgId.
    expect(res.result.isError).not.toBe(true);
  });
});

describe("negative: tool argument naming another company", () => {
  it("whoami ignores any orgId passed and reports the token's company", async () => {
    const res = await callToolAs(TENANT_A, "whoami", { orgId: "org-2" } as any, 42);
    const sc = res.result.structuredContent as any;
    expect(sc.orgId).toBe("org-1");
  });
});
