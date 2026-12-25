import { describe, expect, it } from "vitest";
import { handler } from "../src";
import { mcpFetch } from "./helpers";
import { TENANT_A, TENANT_OTHER_ORG } from "./helpers";

async function listTools(tenant: any): Promise<any[]> {
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const res = await mcpFetch(req, tenant);
  const json = await res.json() as any;
  return json?.result?.tools ?? [];
}

describe("security: tool inputs never carry tenant ids", () => {
  it("no tool accepts orgId, userId, org_id or user_id", async () => {
    const tools = await listTools(TENANT_A);
    for (const tool of tools) {
      const props = Object.keys(tool.inputSchema?.properties ?? {});
      expect(props).not.toContain("orgId");
      expect(props).not.toContain("userId");
      expect(props).not.toContain("org_id");
      expect(props).not.toContain("user_id");
    }
  });
});

describe("security: cross-tenant isolation", () => {
  it("a tool call for tenant A does not expose tenant B's org", async () => {
    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_company_settings", arguments: {} } }),
    });
    const res = await mcpFetch(req, TENANT_A);
    const json = await res.json() as any;
    const text = JSON.stringify(json);
    expect(text).not.toContain(TENANT_OTHER_ORG.orgId);
  });
});
