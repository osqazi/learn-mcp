import { describe, expect, it } from "vitest";
import { TENANT_A, mcpFetch, IncomingRequest } from "./helpers";

interface RpcPayload {
  result: {
    tools?: Array<{
      name: string;
      inputSchema?: { properties?: { question?: { enum?: string[] } } };
      outputSchema?: { type?: string; properties?: Record<string, unknown> };
      annotations?: { readOnlyHint?: boolean };
    }>;
    content?: Array<{ text: string }>;
    isError?: boolean;
  };
}

async function rpc(method: string, params: Record<string, unknown>, id: number): Promise<RpcPayload> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const response = await mcpFetch(request, TENANT_A);
  const dataLine = (await response.text()).split("\n").map((line) => line.trim()).find((line) => line.startsWith("data:"));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data:".length).trim()) as RpcPayload;
}

describe("sales MCP toolset", () => {
  it("advertises read-only sales tools and no KV note tools", async () => {
    const listed = await rpc("tools/list", {}, 1);
    const byName = new Map((listed.result.tools ?? []).map((tool) => [tool.name, tool]));
    for (const name of ["describe_schema", "answer_business_question", "compare_designs"]) {
      expect(byName.get(name)?.outputSchema?.type).toBe("object");
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true);
    }
    const questions = [
      "monthly_revenue", "top_products", "best_customers", "orders_by_month",
      "average_order_value_by_month", "revenue_by_category", "units_by_product",
      "customers_by_city", "repeat_customers", "largest_orders",
    ];
    expect(byName.get("answer_business_question")?.inputSchema?.properties?.question?.enum).toEqual(questions);
    expect(byName.get("compare_designs")?.inputSchema?.properties?.question?.enum).toEqual(questions);
    expect(byName.get("compare_designs")?.outputSchema?.properties).toHaveProperty("differences");
    expect(byName.get("compare_designs")?.outputSchema?.properties).toHaveProperty("anomalies");
    expect(byName.has("create_note")).toBe(false);
    expect(byName.has("list_notes")).toBe(false);
  });

  it("rejects arbitrary question names before opening a database connection", async () => {
    const called = await rpc("tools/call", {
      name: "answer_business_question",
      arguments: { question: "select * from orders", limit: 5 },
    }, 2);
    expect(called.result.isError).toBe(true);
    expect(JSON.stringify(called.result.content)).toMatch(/monthly_revenue|top_products|best_customers/);
  });
});
