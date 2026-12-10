import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src";
import { TENANT_A, TENANT_B, TENANT_OTHER_ORG, mcpFetch, IncomingRequest } from "./helpers";

interface ToolCallPayload {
  result: {
    content: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

async function callToolAs(
  tenant: typeof TENANT_A,
  name: string,
  args: Record<string, unknown>,
  id: number,
): Promise<ToolCallPayload> {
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

// A real unauthenticated /mcp request must be rejected with 401 and a
// WWW-Authenticate header that tells the client where to discover auth metadata.
describe("auth protection", () => {
  it("returns 401 + WWW-Authenticate (resource_metadata) when no token is sent", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);

    expect(response.status).toBe(401);
    const www = response.headers.get("www-authenticate") || response.headers.get("WWW-Authenticate");
    expect(www).toBeTruthy();
    // Should point clients at protected resource metadata (RFC 9728 discovery).
    expect(String(www).toLowerCase()).toContain("resource_metadata");
  });

  it("serves protected resource metadata for discovery", async () => {
    // Ensure the auth env is configured for the test runtime.
    (env as any).BETTER_AUTH_URL = "https://example.com";
    (env as any).BETTER_AUTH_SECRET = "test-secret-at-least-32-chars-long-0000";
    const request = new IncomingRequest("https://example.com/.well-known/oauth-protected-resource", { method: "GET" });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    // The resource identifier must match our /mcp resource.
    expect(body.resource).toContain("/mcp");
    expect(Array.isArray(body.authorization_servers)).toBe(true);
  });
});

describe("tenant isolation + roles", () => {
  it("scopes notes per user (A cannot see B's notes)", async () => {
    const a = await callToolAs(TENANT_A, "create_note", { text: "A private note", kind: "call" }, 1);
    const aId = (a.result.structuredContent as any).id;
    expect(aId).toBeTruthy();

    const bList = await callToolAs(TENANT_B, "list_notes", {}, 2);
    const bNotes = (bList.result.structuredContent as any).notes as Array<{ id: string }>;
    expect(bNotes.some((n) => n.id === aId)).toBe(false);

    // B cannot read A's note by id.
    const bGet = await callToolAs(TENANT_B, "get_note", { id: aId }, 3);
    expect(bGet.result.isError).toBe(true);
  });

  it("scopes notes per company (other org cannot see org-1 notes)", async () => {
    const a = await callToolAs(TENANT_A, "create_note", { text: "Org1 note", kind: "other" }, 10);
    const aId = (a.result.structuredContent as any).id;

    const otherList = await callToolAs(TENANT_OTHER_ORG, "list_notes", {}, 11);
    const notes = (otherList.result.structuredContent as any).notes as Array<{ id: string }>;
    expect(notes.some((n) => n.id === aId)).toBe(false);
  });

  it("exposes verified identity via whoami (from token/membership, not tool args)", async () => {
    const res = await callToolAs(TENANT_B, "whoami", {}, 20);
    const sc = res.result.structuredContent as any;
    expect(sc.userId).toBe("user-b");
    expect(sc.orgId).toBe("org-1");
    expect(sc.role).toBe("member");
  });

  it("denies list_company_members for a non-admin but allows an admin", async () => {
    const denied = await callToolAs(TENANT_B, "list_company_members", {}, 30);
    expect(denied.result.isError).toBe(true);
    expect(denied.result.content[0].text.toLowerCase()).toContain("admin");

    const allowed = await callToolAs(TENANT_A, "list_company_members", {}, 31);
    // Admin call should not be denied as non-admin. (D1 may be empty/unmigrated in test.)
    const text = (allowed.result?.content?.[0]?.text ?? "").toLowerCase();
    expect(text).not.toContain('your role in this company is');
  });
});



