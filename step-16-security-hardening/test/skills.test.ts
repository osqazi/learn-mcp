import { describe, expect, it } from "vitest";
import { TENANT_A, TENANT_B, mcpFetch, IncomingRequest } from "./helpers";

async function mcpJson(method: string, params: Record<string, unknown>, tenant = TENANT_A, id = 1): Promise<any> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const response = await mcpFetch(request, tenant);
  expect(response.status).toBe(200);
  const text = await response.text();
  const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data:".length).trim());
}

describe("skills: shared skill is served", () => {
  it("skills/list includes monthly-sales-review for company A", async () => {
    const res = await mcpJson("skills/list", {}, TENANT_A, 501);
    const text = JSON.stringify(res);
    expect(text).toContain("monthly-sales-review");
  });

  it("skills/list includes monthly-sales-review for company B", async () => {
    const res = await mcpJson("skills/list", {}, TENANT_B, 502);
    const text = JSON.stringify(res);
    expect(text).toContain("monthly-sales-review");
  });

  it("skills/get returns the shared skill by URI", async () => {
    const res = await mcpJson("skills/get", { uri: "skill://monthly-sales-review/SKILL.md" }, TENANT_A, 503);
    const text = JSON.stringify(res);
    expect(text).toContain("monthly-sales-review");
  });

  it("resources/read returns the shared SKILL.md content", async () => {
    const res = await mcpJson("resources/read", { uri: "skill://monthly-sales-review/SKILL.md" }, TENANT_A, 504);
    const text = JSON.stringify(res);
    expect(text).toContain("Monthly sales review");
  });
});

describe("skills: cross-tenant isolation", () => {
  it("A's skills/list does not contain B's org or user identifiers", async () => {
    const res = await mcpJson("skills/list", {}, TENANT_A, 511);
    const text = JSON.stringify(res.result ?? res);
    expect(text).not.toContain("org-b");
    expect(text).not.toContain("user-b");
  });

  it("B's skills/list does not contain A's org or user identifiers", async () => {
    const res = await mcpJson("skills/list", {}, TENANT_B, 512);
    const text = JSON.stringify(res.result ?? res);
    expect(text).not.toContain("org-a");
    expect(text).not.toContain("user-a");
  });

  it("A cannot read B's company-playbook via resources/read", async () => {
    const res = await mcpJson("resources/read", { uri: "skill://company-playbook/SKILL.md" }, TENANT_A, 513);
    const text = JSON.stringify(res);
    expect(text).not.toContain("org-b");
    expect(text).not.toContain("user-b");
  });

  it("skills/get for an unknown skill returns an error", async () => {
    const res = await mcpJson("skills/get", { uri: "skill://does-not-exist/SKILL.md" }, TENANT_A, 514);
    expect(res.error).toBeDefined();
  });
});

describe("skills: admin-only update_company_playbook", () => {
  it("a member receives a clear error", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 521, method: "tools/call", params: { name: "update_company_playbook", arguments: { salesTargets: "x" } } }),
    });
    const response = await mcpFetch(request, TENANT_B);
    expect(response.status).toBe(200);
    const text = await response.text();
    const dataLine = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("data:"));
    expect(dataLine).toBeDefined();
    const parsed = JSON.parse(dataLine!.slice("data:".length).trim());
    expect(parsed.result.isError).toBe(true);
    expect(JSON.stringify(parsed.result)).toContain("admin-only");
  });
});