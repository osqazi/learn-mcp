import { describe, expect, it } from "vitest";
import type { Tenant } from "../src/tenant";
import { TENANT_A, TENANT_OTHER_ORG, mcpFetch, IncomingRequest } from "./helpers";

// A fresh user for each test, so one test's draft never lands in another's.
function freshTenant() {
  return { ...TENANT_A, userId: `user-draft-${crypto.randomUUID()}` };
}

async function callTool(name: string, args: Record<string, unknown>, tenant: Tenant = TENANT_A, id = 601): Promise<any> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await mcpFetch(request, tenant);
  expect(response.status).toBe(200);
  const text = await response.text();
  const dataLine = text.split("\n").map((line) => line.trim()).find((line) => line.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data:".length).trim());
}

describe("draft tools: an order built over several calls", () => {
  it("adds lines, views the draft and clears it", async () => {
    const tenant = freshTenant();

    const first = await callTool("add_to_draft", { productId: "prod-1", quantity: 2 }, tenant);
    expect(first.result.isError).toBeFalsy();
    expect(first.result.structuredContent.draft.lineCount).toBe(1);

    // The draft survives to the next call, which adds a second product and the
    // customer and date the submit needs.
    const second = await callTool(
      "add_to_draft",
      { productId: "prod-2", quantity: 3, customerId: "cust-1", orderDate: "2026-12-01" },
      tenant,
    );
    expect(second.result.structuredContent.draft.lineCount).toBe(2);
    expect(second.result.structuredContent.draft.totalUnits).toBe(5);
    expect(second.result.structuredContent.draft.readyToSubmit).toBe(true);

    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft.items).toHaveLength(2);
    expect(viewed.result.structuredContent.draft.orderId).toBe(second.result.structuredContent.draft.orderId);

    const firstClear = await callTool("clear_draft", {}, tenant);
    expect(firstClear.result.structuredContent.pendingConfirmation).toBe(true);
    const confirmationToken = firstClear.result.structuredContent.confirmationToken;
    const cleared = await callTool("clear_draft", { confirmationToken }, tenant);
    expect(cleared.result.structuredContent.draft).toBeNull();

    const afterClear = await callTool("view_draft", {}, tenant);
    expect(afterClear.result.structuredContent.draft).toBeNull();
  });

  it("adds to the quantity when the same product is added twice", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 2 }, tenant);
    const again = await callTool("add_to_draft", { productId: "prod-1", quantity: 3 }, tenant);
    expect(again.result.structuredContent.draft.lineCount).toBe(1);
    expect(again.result.structuredContent.draft.totalUnits).toBe(5);
  });

  it("keeps one user's draft away from another user's view", async () => {
    const tenant = freshTenant();
    const otherCompany = { ...TENANT_OTHER_ORG, userId: `user-draft-${crypto.randomUUID()}` };

    await callTool("add_to_draft", { productId: "prod-1", quantity: 2 }, tenant);

    const otherView = await callTool("view_draft", {}, otherCompany);
    expect(otherView.result.structuredContent.draft).toBeNull();
  });

  it("refuses to submit a draft that has no customer or date, and keeps it", async () => {
    const tenant = freshTenant();
    await callTool("add_to_draft", { productId: "prod-1", quantity: 2 }, tenant);

    const submitted = await callTool("submit_draft", {}, tenant);
    expect(submitted.result.isError).toBe(true);
    expect(JSON.stringify(submitted.result)).toContain("customer ID");

    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft.lineCount).toBe(1);
  });

  it("stops 30 simultaneous write tool calls at 20", async () => {
    const tenant = freshTenant();

    // Send 30 write tool calls at the same time over the MCP endpoint. The
    // user's object takes them in turn, so exactly 20 pass and 10 are blocked.
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant, 800 + index),
      ),
    );
    const passed = results.filter((result) => !result.result.isError);
    const blocked = results.filter((result) => result.result.isError);

    expect(passed).toHaveLength(20);
    expect(blocked).toHaveLength(10);
    for (const result of blocked) {
      const text = result.result.content[0].text;
      expect(text).toContain("20 write calls per user per minute");
      expect(text).toContain("Try again in");
    }
  });

  it("stops at 20 write calls a minute and says when to retry", async () => {
    const tenant = freshTenant();

    for (let call = 0; call < 20; call++) {
      const added = await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant, 700 + call);
      expect(added.result.isError).toBeFalsy();
    }

    const blocked = await callTool("add_to_draft", { productId: "prod-1", quantity: 1 }, tenant, 750);
    expect(blocked.result.isError).toBe(true);
    const text = blocked.result.content[0].text;
    expect(text).toContain("20 write calls per user per minute");
    expect(text).toContain("Try again in");
    expect(text).toContain("nothing changed");

    // The blocked call changed nothing, and a read tool still works.
    const viewed = await callTool("view_draft", {}, tenant);
    expect(viewed.result.structuredContent.draft.totalUnits).toBe(20);
  });
});
