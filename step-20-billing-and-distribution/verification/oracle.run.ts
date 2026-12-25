import { expect, test } from "vitest";
import { handler } from "../src";
import oracleMarkdown from "./oracle.md?raw";

// Test identities with the real companies that hold the seeded sales rows.
// user-a: the step-17 seeded company (SEED_ORG_ID). user-c: a second company
// with its own rows, used for cross-tenant checks.
const USER_A = { userId: "user-a", orgId: "89d560e1d0ff4b9ab663770f817fe37e", role: "admin", tier: "shared" as const, email: "a@example.com" };
const USER_C = { userId: "user-c", orgId: "53bc317efbdf4c998fad80092cc851e7", role: "admin", tier: "enterprise" as const, email: "c@example.com" };
const TENANTS: Record<string, typeof USER_A | typeof USER_C> = { "user-a": USER_A, "user-c": USER_C };

// Use the Cloudflare Workers Request so the handler sees a normal request.
const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

type Case = {
  id: number;
  category: string;
  question: string;
  tool: string;
  args: unknown;
  user: string;
  match: "exact" | "subset" | "count" | "ordered";
  expected: unknown;
  notes: string;
};

function parseCases(markdown: string): Case[] {
  const cases: Case[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!/^\|\s*\d+\s*\|/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 9) continue;
    const strip = (text: string) => text.replace(/^`/, "").replace(/`$/, "");
    cases.push({
      id: Number(cells[0]),
      category: cells[1],
      question: cells[2],
      tool: cells[3],
      args: JSON.parse(strip(cells[4])),
      user: cells[5],
      match: cells[6] as Case["match"],
      expected: JSON.parse(strip(cells[7])),
      notes: cells[8],
    });
  }
  return cases;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, val]) => `${JSON.stringify(key)}:${stable(val)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function rowsOf(structured: any): unknown[] {
  if (Array.isArray(structured?.rows)) return structured.rows;
  if (Array.isArray(structured?.orders)) return structured.orders;
  return [];
}

async function callTool(tenant: typeof USER_A | typeof USER_C, name: string, args: unknown) {
  const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
  const response = await handler.fetch(request, { authInfo: { tenant } } as any);
  const text = await response.text();
  const dataLine = text.split("\n").map((line) => line.trim()).find((line) => line.startsWith("data:"));
  if (!dataLine) throw new Error(`No MCP data line in response (status ${response.status}): ${text.slice(0, 300)}`);
  const payload = JSON.parse(dataLine.slice("data:".length).trim());
  if (payload.error) throw new Error(`MCP error: ${JSON.stringify(payload.error)}`);
  return payload.result as { content?: Array<{ type: string; text?: string }>; structuredContent?: any; isError?: boolean };
}

function compare(testCase: Case, actual: unknown): string | null {
  const normalize = (value: unknown) => JSON.parse(JSON.stringify(value));
  const expected = normalize(testCase.expected);
  const got = normalize(actual);
  switch (testCase.match) {
    case "exact":
      return stable(got) === stable(expected) ? null : `expected ${JSON.stringify(expected)} but got ${JSON.stringify(got)}`;
    case "ordered": {
      const actualRows = rowsOf(got);
      return stable(actualRows) === stable(expected) ? null : `expected ordered rows ${JSON.stringify(expected)} but got ${JSON.stringify(actualRows)}`;
    }
    case "subset": {
      const actualRows = rowsOf(got);
      const expectedRows = expected as unknown[];
      const missing = expectedRows.filter((row) => !actualRows.some((a) => stable(a) === stable(row)));
      return missing.length === 0 ? null : `missing ${missing.length} expected row(s): ${JSON.stringify(missing.slice(0, 2))}`;
    }
    case "count": {
      const exp = expected as { count: number };
      const count = typeof got?.count === "number" ? got.count : rowsOf(got).length;
      return count === exp.count ? null : `expected count ${exp.count} but got ${count}`;
    }
  }
}

test("oracle: tools over MCP match verification/oracle.md as user-a and user-c", async () => {
  const cases = parseCases(oracleMarkdown);
  expect(cases.length, "oracle cases parsed").toBeGreaterThanOrEqual(10);

  const mismatches: string[] = [];
  for (const testCase of cases) {
    const tenant = TENANTS[testCase.user];
    if (!tenant) {
      mismatches.push(`#${testCase.id} ${testCase.tool}: unknown user ${testCase.user}`);
      continue;
    }
    try {
      const result = await callTool(tenant, testCase.tool, testCase.args);
      if (result.isError) {
        mismatches.push(`#${testCase.id} ${testCase.tool} (${testCase.user}): tool returned isError: ${result.content?.[0]?.text}`);
        continue;
      }
      const structured = result.structuredContent;
      const problem = compare(testCase, structured);
      if (problem) {
        mismatches.push(`#${testCase.id} ${testCase.tool} (${testCase.user}, ${testCase.match}): ${problem}`);
      } else if (testCase.category === "cross-tenant" && testCase.tool === "list_orders") {
        // Cross-tenant check: user-c's orders must not include any of user-a's order IDs.
        const aResult = await callTool(USER_A, "list_orders", { limit: 20 });
        const aIds = new Set(rowsOf(aResult.structuredContent).map((row: any) => row.order_id));
        const leaked = rowsOf(result.structuredContent).filter((row: any) => aIds.has(row.order_id)).map((row: any) => row.order_id);
        if (leaked.length > 0) mismatches.push(`#${testCase.id} cross-tenant leak: user-c returned user-a order IDs ${JSON.stringify(leaked)}`);
      }
    } catch (error) {
      mismatches.push(`#${testCase.id} ${testCase.tool} (${testCase.user}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (mismatches.length > 0) {
    console.error(`\nORACLE MISMATCHES (${mismatches.length} of ${cases.length} cases):`);
    for (const line of mismatches) console.error(`  - ${line}`);
  } else {
    console.log(`\nORACLE PASS: all ${cases.length} cases match the expected values.`);
  }
  expect(mismatches, "no oracle mismatches").toEqual([]);
});
