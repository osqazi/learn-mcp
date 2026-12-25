import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Tenant } from "../src/tenant";
import { sealConfirmation } from "../src/confirm";
import { TENANT_A, TENANT_OTHER_ORG, authInfo, mcpFetch, IncomingRequest } from "./helpers";

function freshTenant() {
  return { ...TENANT_A, userId: `user-sec-${crypto.randomUUID()}` };
}

const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

function ctxFor(tenant: Tenant) {
  return { http: { authInfo: authInfo(tenant) } };
}

async function parseRpc(response: Response): Promise<any> {
  const text = await response.text();
  const dataLine = text.split("\n").map((line) => line.trim()).find((line) => line.startsWith("data:"));
  if (dataLine) return JSON.parse(dataLine.slice("data:".length).trim());
  return JSON.parse(text);
}

async function callTool(name: string, args: Record<string, unknown>, tenant: Tenant, id = 901): Promise<any> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await mcpFetch(request, tenant);
  expect(response.status).toBe(200);
  return parseRpc(response);
}

async function callModernTool(
  name: string,
  params: Record<string, unknown>,
  tenant: Tenant,
  id = 950,
): Promise<any> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, _meta: MODERN_META, ...params },
    }),
  });
  const response = await mcpFetch(request, tenant);
  expect(response.status).toBe(200);
  return parseRpc(response);
}

beforeAll(async () => {
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS user (id text PRIMARY KEY NOT NULL, email text, name text);" +
      "CREATE TABLE IF NOT EXISTS member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text, created_at integer);",
  );
  await env.DB.prepare("INSERT OR IGNORE INTO user (id, email, name) VALUES (?1, ?2, ?3)")
    .bind("user-to-remove", "remove-me@example.com", "Remove Me")
    .run();
});

describe("security: confirmation state is sealed and bound", () => {
  it("a confirmation token from one user is refused for another user", async () => {
    const tenant = freshTenant();
    const other = { ...TENANT_OTHER_ORG, userId: `user-sec-${crypto.randomUUID()}` };

    // Build a draft and get a confirmation token as tenant.
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const first = await callTool("clear_draft", {}, tenant);
    expect(first.result.structuredContent.pendingConfirmation).toBe(true);
    const token = first.result.structuredContent.confirmationToken;

    // Replaying the token as a different user must be refused.
    const replay = await callTool("clear_draft", { confirmationToken: token }, other);
    expect(replay.result.isError).toBe(true);
    expect(String(replay.result.content[0].text).toLowerCase()).toContain("refused");
  });

  it("a malformed confirmation token is refused", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const res = await callTool("clear_draft", { confirmationToken: "not-a-valid-token" }, tenant);
    expect(res.result.isError).toBe(true);
    expect(String(res.result.content[0].text).toLowerCase()).toContain("refused");
  });

  it("an expired confirmation token is refused", async () => {
    const tenant = freshTenant();
    const added = await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const orderId = added.result.structuredContent.draft.orderId as string;
    const expired = await sealConfirmation({
      tool: "clear_draft",
      args: { orderId },
      ctx: ctxFor(tenant),
      ttlSeconds: -10,
    });

    const res = await callTool("clear_draft", { confirmationToken: expired }, tenant);
    expect(res.result.isError).toBe(true);
    expect(String(res.result.content[0].text)).toContain("expired");

    // The draft is still there after the refused confirmation.
    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft).not.toBeNull();
  });

  it("a confirmation token cannot be reused after the draft is cleared", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const first = await callTool("clear_draft", {}, tenant);
    const token = first.result.structuredContent.confirmationToken;
    const ok = await callTool("clear_draft", { confirmationToken: token }, tenant);
    expect(ok.result.isError).toBeFalsy();

    // A fresh draft has a different order ID, so the old token is refused.
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const second = await callTool("clear_draft", { confirmationToken: token }, tenant);
    expect(second.result.isError).toBe(true);
    expect(String(second.result.content[0].text)).toContain("changed_arguments");
  });
});

describe("security: changed arguments are refused", () => {
  const args = {
    orderId: "ord-sec-changed",
    customerId: "cust-1",
    orderDate: "2026-12-01",
    items: [{ productId: "prod-1", quantity: 1 }],
  };

  it("a confirmation token minted for one create_order cannot be used with different arguments", async () => {
    const tenant = freshTenant();
    const first = await callTool("create_order", args, tenant);
    expect(first.result.isError).toBeFalsy();
    expect(first.result.structuredContent.pendingConfirmation).toBe(true);
    const token = first.result.structuredContent.confirmationToken as string;

    const changed = await callTool(
      "create_order",
      { ...args, items: [{ productId: "prod-1", quantity: 5 }], confirmationToken: token },
      tenant,
    );
    expect(changed.result.isError).toBe(true);
    expect(String(changed.result.content[0].text)).toContain("changed_arguments");
  });
});

describe("security: every destructive tool asks for confirmation", () => {
  it("create_order, bulk_import_orders, add_policy_document, remove_member and submit_draft ask first", async () => {
    const tenant = freshTenant();

    const order = await callTool("create_order", {
      orderId: "ord-sec-confirm",
      customerId: "cust-1",
      orderDate: "2026-12-01",
      items: [{ productId: "prod-1", quantity: 1 }],
    }, tenant);
    expect(order.result.structuredContent.pendingConfirmation).toBe(true);
    expect(order.result.structuredContent.confirmationToken).toBeTruthy();

    const csv = "order_id,customer_id,order_date,product_id,quantity\nIMP-SEC-1,cust-1,2026-12-01,prod-1,1";
    const imported = await callTool("bulk_import_orders", { csv }, tenant);
    expect(imported.result.structuredContent.pendingConfirmation).toBe(true);
    expect(imported.result.structuredContent.confirmationToken).toBeTruthy();

    const policy = await callTool("add_policy_document", {
      documentId: "sec-doc",
      title: "Security rules",
      content: "1. Ask before you write.",
    }, tenant);
    expect(policy.result.structuredContent.pendingConfirmation).toBe(true);
    expect(policy.result.structuredContent.confirmationToken).toBeTruthy();

    const removed = await callTool("remove_member", { email: "remove-me@example.com" }, tenant);
    expect(removed.result.structuredContent.pendingConfirmation).toBe(true);
    expect(removed.result.structuredContent.confirmationToken).toBeTruthy();

    await callTool("add_to_draft", { productId: "prod-1", quantity: 1, customerId: "cust-1", orderDate: "2026-12-01" }, tenant);
    const submitted = await callTool("submit_draft", {}, tenant);
    expect(submitted.result.structuredContent.pendingConfirmation).toBe(true);
    expect(submitted.result.structuredContent.confirmationToken).toBeTruthy();
  });
});

describe("security: elicitation with input_required and sealed requestState", () => {
  it("asks with a form elicitation and proceeds only after an accepted answer", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);

    const first = await callModernTool("clear_draft", { arguments: {} }, tenant, 960);
    const result = first.result;
    expect(result.resultType).toBe("input_required");
    expect(result.inputRequests.confirm.method).toBe("elicitation/create");
    expect(result.inputRequests.confirm.params.mode).toBe("form");
    expect(result.inputRequests.confirm.params.message).toContain("CLEAR");
    expect(typeof result.requestState).toBe("string");

    const retry = await callModernTool("clear_draft", {
      arguments: {},
      requestState: result.requestState,
      inputResponses: { confirm: { action: "accept", content: { confirm: "CLEAR" } } },
    }, tenant, 961);
    expect(retry.error).toBeUndefined();
    expect(retry.result.resultType).toBe("complete");
    expect(retry.result.structuredContent.draft).toBeNull();

    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft).toBeNull();
  });

  it("refuses an accepted answer with the wrong typed text", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const first = await callModernTool("clear_draft", { arguments: {} }, tenant, 962);
    const state = first.result.requestState as string;

    const retry = await callModernTool("clear_draft", {
      arguments: {},
      requestState: state,
      inputResponses: { confirm: { action: "accept", content: { confirm: "NOPE" } } },
    }, tenant, 963);
    expect(retry.result.isError).toBe(true);
    expect(String(retry.result.content[0].text)).toContain("did not match");

    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft).not.toBeNull();
  });

  it("refuses a tampered, expired or missing requestState and a state from another company", async () => {
    const tenant = freshTenant();
    const added = await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const orderId = added.result.structuredContent.draft.orderId as string;

    // Tampered state: the SDK refuses before the tool runs.
    const first = await callModernTool("clear_draft", { arguments: {} }, tenant, 964);
    const state = first.result.requestState as string;
    // Change a character in the middle, not the last one: base64url can ignore
    // a change to the unused bits of the final character.
    const cut = Math.floor(state.length / 2);
    const tampered = `${state.slice(0, cut)}${state[cut] === "A" ? "B" : "A"}${state.slice(cut + 1)}`;
    const bad = await callModernTool("clear_draft", {
      arguments: {},
      requestState: tampered,
      inputResponses: { confirm: { action: "accept", content: { confirm: "CLEAR" } } },
    }, tenant, 965);
    expect(bad.error).toBeDefined();
    expect(bad.error.message).toContain("Invalid or expired requestState");

    // Expired state: signed with a negative TTL.
    const expired = await sealConfirmation({
      tool: "clear_draft",
      args: { orderId },
      ctx: ctxFor(tenant),
      ttlSeconds: -10,
    });
    const expiredRes = await callModernTool("clear_draft", {
      arguments: {},
      requestState: expired,
      inputResponses: { confirm: { action: "accept", content: { confirm: "CLEAR" } } },
    }, tenant, 966);
    expect(expiredRes.error).toBeDefined();

    // State replayed by a different company is refused.
    const other = { ...TENANT_OTHER_ORG, userId: `user-sec-${crypto.randomUUID()}` };
    const cross = await callModernTool("clear_draft", {
      arguments: {},
      requestState: state,
      inputResponses: { confirm: { action: "accept", content: { confirm: "CLEAR" } } },
    }, other, 967);
    expect(cross.error).toBeDefined();
    expect(cross.error.message).toContain("Invalid or expired requestState");

    // Missing state does not execute: it asks a fresh question instead.
    const missing = await callModernTool("clear_draft", {
      arguments: {},
      inputResponses: { confirm: { action: "accept", content: { confirm: "CLEAR" } } },
    }, tenant, 968);
    expect(missing.result.resultType).toBe("input_required");

    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft).not.toBeNull();
  });
});

describe("security: a confirmation token replayed with a different company is refused", () => {
  it("refuses a fallback token from another company", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant);
    const first = await callTool("clear_draft", {}, tenant);
    const token = first.result.structuredContent.confirmationToken;

    const crossCompany = { ...tenant, orgId: "org-evil" };
    const res = await callTool("clear_draft", { confirmationToken: token }, crossCompany as any);
    expect(res.result.isError).toBe(true);
  });
});
