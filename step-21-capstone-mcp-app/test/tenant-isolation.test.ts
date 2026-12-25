import { describe, expect, it } from "vitest";
import { handler } from "../src";
import { mcpFetch, authInfo } from "./helpers";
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

describe("tenant isolation: tool inputs never carry a company or user id", () => {
  it("exposes no tool whose input schema accepts orgId or userId", async () => {
    const tools = await listTools(TENANT_A);
    for (const tool of tools) {
      const props = (tool.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(props)).not.toContain("orgId");
      expect(Object.keys(props)).not.toContain("userId");
      expect(Object.keys(props)).not.toContain("org_id");
      expect(Object.keys(props)).not.toContain("user_id");
    }
  });

});
