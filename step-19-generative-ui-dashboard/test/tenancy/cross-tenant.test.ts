import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveTenant, tenantKey } from "../../src/tenant";
import { TENANT_A, TENANT_B, TENANT_OTHER_ORG, mcpFetch, IncomingRequest } from "../helpers";

// Local aliases for the two companies under test.
const COMPANY_A = { userId: "user-a", orgId: "org-a", role: "admin", tier: "shared" as const, email: "a@acme.example" };
const COMPANY_B = { userId: "user-b", orgId: "org-b", role: "admin", tier: "enterprise" as const, email: "b@beta.example" };

interface ToolCallPayload {
  result: { content: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
}

async function callToolAs(tenant: typeof COMPANY_A, name: string, args: Record<string, unknown>, id: number): Promise<ToolCallPayload> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await mcpFetch(request, tenant as any);
  expect(response.status).toBe(200);
  const text = await response.text();
  const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data:".length).trim()) as ToolCallPayload;
}

beforeAll(async () => {
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS organization (id text PRIMARY KEY NOT NULL, name text NOT NULL, slug text NOT NULL, logo text, created_at integer NOT NULL, metadata text);" +
      "CREATE TABLE IF NOT EXISTS user (id text PRIMARY KEY NOT NULL, name text NOT NULL, email text NOT NULL, email_verified integer DEFAULT 0 NOT NULL, image text, created_at integer NOT NULL, updated_at integer NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text DEFAULT 'member' NOT NULL, created_at integer NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS tenants (org_id text PRIMARY KEY NOT NULL, tier text NOT NULL DEFAULT 'shared', db_binding text NOT NULL DEFAULT 'HYPERDRIVE');",
  );
  // Seed two companies.
  await env.DB.prepare("INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?1, ?2, ?3, ?4)")
    .bind("org-a", "Acme", "acme", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?1, ?2, ?3, ?4)")
    .bind("org-b", "Beta", "beta", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)")
    .bind("user-a", "User A", "a@acme.example", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?4)")
    .bind("user-b", "User B", "b@beta.example", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind("mem-a", "org-a", "user-a", "admin", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind("mem-b", "org-b", "user-b", "admin", Date.now()).run();
  await env.DB.prepare("INSERT OR IGNORE INTO tenants (org_id, tier, db_binding) VALUES (?1, ?2, ?3)")
    .bind("org-a", "shared", "HYPERDRIVE").run();
  await env.DB.prepare("INSERT OR IGNORE INTO tenants (org_id, tier, db_binding) VALUES (?1, ?2, ?3)")
    .bind("org-b", "enterprise", "HYPERDRIVE_ENTERPRISE").run();
});

describe("tenancy: company A cannot resolve company B", () => {
  it("resolveTenant refuses A for B (no membership)", async () => {
    const r = await resolveTenant(env.DB, { sub: "user-a", org_id: "org-b", email: "a@acme.example" });
    expect(r.ok).toBe(false);
  });

  it("resolveTenant refuses B for A", async () => {
    const r = await resolveTenant(env.DB, { sub: "user-b", org_id: "org-a", email: "b@beta.example" });
    expect(r.ok).toBe(false);
  });

  it("switching to a company the user does not belong to fails", async () => {
    const r = await resolveTenant(env.DB, { sub: "user-a", org_id: "org-b", email: "a@acme.example" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(403);
  });
});

describe("tenancy: KV keys are company-scoped", () => {
  it("A and B never share a KV key", () => {
    expect(tenantKey(COMPANY_A as any, "settings")).not.toBe(tenantKey(COMPANY_B as any, "settings"));
    expect(tenantKey(COMPANY_A as any, "settings")).toBe("org:org-a:settings");
    expect(tenantKey(COMPANY_B as any, "settings")).toBe("org:org-b:settings");
  });
});

describe("tenancy: guessed order IDs and tool args", () => {
  it("whoami reports the token's company, ignoring any passed orgId", async () => {
    const res = await callToolAs(COMPANY_A as any, "whoami", { orgId: "org-b" } as any, 101);
    const sc = res.result.structuredContent as any;
    expect(sc.orgId).toBe("org-a");
  });

  it("an injected company name or id in tool arguments cannot switch companies", async () => {
    // A strict write tool rejects the injected company fields.
    const write = await callToolAs(COMPANY_A as any, "create_order", {
      orderId: "ORD-INJECT-1",
      customerId: "cust-1",
      orderDate: "2026-12-01",
      items: [{ productId: "prod-1", quantity: 1 }],
      orgId: "org-b",
      company: "Beta",
      companyName: "Beta",
    } as any, 107);
    expect(write.result.isError).toBe(true);
    expect(JSON.stringify(write.result)).not.toContain("org-b");

    // A read tool strips the injected fields and answers for the token's company.
    const who = await callToolAs(COMPANY_A as any, "whoami", {
      orgId: "org-b",
      org_id: "org-b",
      company: "Beta",
      companyName: "Beta",
    } as any, 108);
    expect((who.result.structuredContent as any).orgId).toBe("org-a");
  });

  it("list_my_companies as A returns only A's companies", async () => {
    const res = await callToolAs(COMPANY_A as any, "list_my_companies", {}, 102);
    const companies = (res.result.structuredContent as any)?.companies ?? [];
    const orgIds = companies.map((c: any) => c.orgId);
    expect(orgIds).toContain("org-a");
    expect(orgIds).not.toContain("org-b");
  });

  it("list_company_members as A does not list B's members", async () => {
    const res = await callToolAs(COMPANY_A as any, "list_company_members", {}, 103);
    // Either succeeds with A's members only, or is denied; must never expose B.
    const text = JSON.stringify(res.result);
    expect(text).not.toContain("user-b");
    expect(text).not.toContain("org-b");
  });

  it("get_company_settings as A does not return B's settings", async () => {
    const res = await callToolAs(COMPANY_A as any, "get_company_settings", {}, 104);
    // Result must not mention B's org or user.
    const text = JSON.stringify(res.result);
    expect(text).not.toContain("org-b");
  });
});

describe("tenancy: DB-backed sales tools fail closed without B's data", () => {
  for (const name of ["describe_schema", "list_orders", "get_sales_summary", "answer_business_question", "search_sales_policy", "find_products"]) {
    it(`${name} as A does not expose B's data`, async () => {
      const args = name === "answer_business_question" ? { question: "monthly_revenue", limit: 5 } :
        name === "get_sales_summary" ? { groupBy: "month", limit: 5 } :
        name === "search_sales_policy" ? { question: "discount limit" } :
        name === "find_products" ? { query: "coffee" } : {};
      const res = await callToolAs(COMPANY_A as any, name, args as any, 200);
      const text = JSON.stringify(res.result);
      // Must not contain B's identifiers; an error or empty result is acceptable.
      expect(text).not.toContain("org-b");
      expect(text).not.toContain("user-b");
    });
  }
});

describe("tenancy: add_policy_document is admin-only", () => {
  it("a member receives a clear error", async () => {
    const res = await callToolAs(TENANT_B as any, "add_policy_document", { documentId: "x", title: "X", content: "1. rule" }, 401);
    expect(res.result.isError).toBe(true);
    expect(JSON.stringify(res.result)).toContain("admin-only");
  });
});

describe("tenancy: access after removal", () => {
  it("after removing A's membership, resolveTenant refuses A", async () => {
    await env.DB.prepare("DELETE FROM member WHERE organization_id = ?1 AND user_id = ?2")
      .bind("org-a", "user-a").run();
    const r = await resolveTenant(env.DB, { sub: "user-a", org_id: "org-a", email: "a@acme.example" });
    expect(r.ok).toBe(false);
    // Restore for other tests.
    await env.DB.prepare("INSERT OR IGNORE INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind("mem-a", "org-a", "user-a", "admin", Date.now()).run();
  });
});

describe("tenancy: events never cross companies", () => {
  it("list_recent_events as A does not expose B's events", async () => {
    const res = await callToolAs(COMPANY_A as any, "list_recent_events", { limit: 5 }, 501);
    const text = JSON.stringify(res.result);
    expect(text).not.toContain("org-b");
    expect(text).not.toContain("user-b");
  });
});

describe("tenancy: resources and prompts are not cross-tenant", () => {
  it("resources/list and prompts/list do not error the protocol", async () => {
    for (const method of ["resources/list", "prompts/list"]) {
      const request = new IncomingRequest("http://example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 300, method, params: {} }),
      });
      const response = await mcpFetch(request, COMPANY_A as any);
      expect(response.status).toBe(200);
    }
  });
});
