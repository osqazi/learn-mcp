import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { TENANT_A, mcpFetch } from "./helpers";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

interface ToolCallPayload {
  jsonrpc: string;
  id: number;
  result: {
    content: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

interface AdvertisedTool {
  name: string;
  description?: string;
  outputSchema?: { type?: string };
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

interface ListToolsPayload { jsonrpc: string; id: number; result: { tools: AdvertisedTool[] }; }

async function rpc(method: string, params: Record<string, unknown>, id: number): Promise<unknown> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
    const response = await mcpFetch(request, TENANT_A);
  expect(response.status).toBe(200);
  const dataLine = (await response.text()).split("\n").map((line) => line.trim()).find((line) => line.startsWith("data:"));
  expect(dataLine).toBeDefined();
  const payload = JSON.parse(dataLine!.slice("data:".length).trim()) as { jsonrpc: string; id: number };
  expect(payload.jsonrpc).toBe("2.0");
  expect(payload.id).toBe(id);
  return payload;
}

async function callTool(name: string, args: Record<string, unknown>, id: number): Promise<ToolCallPayload> {
  return (await rpc("tools/call", { name, arguments: args }, id)) as ToolCallPayload;
}
async function listTools(id: number): Promise<ListToolsPayload> {
  return (await rpc("tools/list", {}, id)) as ListToolsPayload;
}

const MODERN_PROTOCOL_VERSION = "2026-07-28";

// `subscriptions/listen` exists only on the 2026-07-28 era. A modern request
// names the revision in the MCP-Protocol-Version header and carries the same
// per-request envelope in `_meta`; the handler rejects one without the other.
function modernRequest(
  method: string,
  params: Record<string, unknown>,
  id: number,
): Request {
  return new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": MODERN_PROTOCOL_VERSION,
      "Mcp-Method": method,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN_PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": {
            name: "vitest",
            version: "1.0.0",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}
function textOf(payload: ToolCallPayload): string {
  return payload.result.content.map((item) => item.text).join("\n");
}
function noteIdFrom(text: string): string {
  const match = text.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  expect(match).not.toBeNull();
  return match![1]!;
}

describe("notes toolset", () => {
  beforeEach(async () => {
    const listed = await env.NOTES.list();
    await Promise.all(listed.keys.map((key) => env.NOTES.delete(key.name)));
  });

  it("saves a note in KV and reads it back in a later request", async () => {
    const created = await callTool("create_note", { text: "Called Ali at Karachi Foods, wants a price list on Friday.", kind: "call" }, 1);
    expect(created.result.isError).toBeUndefined();
    expect(created.result.structuredContent).toMatchObject({ kind: "call" });
    const id = noteIdFrom(textOf(created));
    const fetched = await callTool("get_note", { id }, 2);
    expect(fetched.result.isError).toBeUndefined();
    expect(textOf(fetched)).toContain("price list on Friday");
    expect(fetched.result.structuredContent).toMatchObject({ id, kind: "call", text: "Called Ali at Karachi Foods, wants a price list on Friday." });
  });

  it("lists notes with previews and filters by kind", async () => {
    const callId = noteIdFrom(textOf(await callTool("create_note", { text: "Send the Karachi Foods price list.", kind: "call" }, 1)));
    const emailId = noteIdFrom(textOf(await callTool("create_note", { text: "Invoice 4092 chased by email.", kind: "email" }, 2)));
    const listed = await callTool("list_notes", {}, 3);
    expect(textOf(listed)).toContain(callId);
    expect(textOf(listed)).toContain(emailId);
    const structured = listed.result.structuredContent as { count: number; notes: Array<{ id: string; preview: string }> } | undefined;
    // Other test files may share the same KV pool; assert our two notes are present.
    expect(structured?.count).toBeGreaterThanOrEqual(2);
    const ids = (structured?.notes ?? []).map((n) => n.id);
    expect(ids).toContain(callId);
    expect(ids).toContain(emailId);
    expect(structured?.notes.every((note) => note.preview.length <= 80)).toBe(true);
    const callsOnly = await callTool("list_notes", { kind: "call" }, 4);
    expect(textOf(callsOnly)).toContain(callId);
    expect(textOf(callsOnly)).not.toContain(emailId);
  });

  it("returns a recoverable error for an unknown note id", async () => {
    const unknownId = "11111111-2222-3333-4444-555555555555";
    const fetched = await callTool("get_note", { id: unknownId }, 1);
    expect(fetched.result.isError).toBe(true);
    expect(textOf(fetched)).toContain("list_notes");
    const deleted = await callTool("delete_note", { id: unknownId }, 2);
    expect(deleted.result.isError).toBe(true);
  });

  it("turns invalid input into an actionable error instead of a failure", async () => {
    const missingText = await callTool("create_note", {}, 1);
    expect(missingText.result.isError).toBe(true);
    expect(textOf(missingText)).toContain("text");
    const tooLong = await callTool("create_note", { text: "x".repeat(1001), kind: "other" }, 2);
    expect(tooLong.result.isError).toBe(true);
    const missingKind = await callTool("create_note", { text: "Kindless note." }, 3);
    expect(missingKind.result.isError).toBe(true);
    expect(textOf(missingKind).toLowerCase()).toContain("kind");
    const badLimit = await callTool("list_notes", { limit: 500 }, 4);
    expect(badLimit.result.isError).toBe(true);
    const badId = await callTool("get_note", { id: "not-a-uuid" }, 5);
    expect(badId.result.isError).toBe(true);
  });

  it("deletes a note so a later read reports it missing", async () => {
    const created = await callTool("create_note", { text: "Scratch note to delete.", kind: "other" }, 1);
    const id = noteIdFrom(textOf(created));
    const deleted = await callTool("delete_note", { id }, 2);
    expect(deleted.result.isError).toBeUndefined();
    const fetched = await callTool("get_note", { id }, 3);
    expect(fetched.result.isError).toBe(true);
  });

  it("keeps 20 concurrent create_note calls distinct", async () => {
    const texts = Array.from({ length: 20 }, (_, index) => `Rep note ${index + 1}`);
    const created = await Promise.all(texts.map((text, index) => callTool("create_note", { text, kind: "other" }, index + 1)));
    const ids = created.map((payload) => noteIdFrom(textOf(payload)));
    expect(new Set(ids).size).toBe(texts.length);
  });

  it("advertises output schemas and safety annotations", async () => {
    const { result } = await listTools(1);
    const byName = new Map(result.tools.map((tool) => [tool.name, tool]));
    for (const name of ["list_notes", "get_note", "create_note", "delete_note"]) {
      expect(byName.get(name)?.outputSchema?.type).toBe("object");
      expect(byName.get(name)?.annotations?.openWorldHint).toBe(false);
    }
    expect(byName.get("delete_note")?.annotations?.destructiveHint).toBe(true);
  });

  it("exposes notes as resources and a resource template", async () => {
    const created = await callTool("create_note", { text: "Karachi Foods asked for net 30.", kind: "call" }, 1);
    const id = noteIdFrom(textOf(created));

    const listed = (await rpc("resources/list", {}, 2)) as any;
    const resources = listed.result.resources as Array<any>;
    expect(resources.some((r) => r.uri === `note://${id}`)).toBe(true);
    const note = resources.find((r) => r.uri === `note://${id}`);
    expect(note.mimeType).toBe("text/plain");
    expect(note.description).toContain("Karachi Foods");

    const templates = (await rpc("resources/templates/list", {}, 3)) as any;
    const t = templates.result.resourceTemplates as Array<any>;
    expect(t.some((x) => x.uriTemplate === "note://{id}")).toBe(true);

    const read = (await rpc("resources/read", { uri: `note://${id}` }, 4)) as any;
    const contents = read.result.contents as Array<any>;
    expect(contents[0].uri).toBe(`note://${id}`);
    expect(contents[0].text).toContain("Karachi Foods asked for net 30.");
  });

  it("offers a summarize_notes prompt with an optional tag argument", async () => {
    const listed = (await rpc("prompts/list", {}, 1)) as any;
    const prompts = listed.result.prompts as Array<any>;
    const prompt = prompts.find((p) => p.name === "summarize_notes");
    expect(prompt).toBeDefined();
    expect(prompt.arguments?.some((a: any) => a.name === "tag" && a.required !== true)).toBe(true);

    const got = (await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "call" } }, 2)) as any;
    const msgText = JSON.stringify(got.result.messages);
    expect(msgText).toContain("list_notes");
    expect(msgText).toContain("resources/read");
    expect(msgText).toContain("call");
  });

  it("tells an open subscriptions/listen stream when the note list changes", async () => {
    // Use the authenticated handler directly (auth covered in auth.test.ts).
    const listening = await mcpFetch(
      new IncomingRequest("http://example.com/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "subscriptions/listen",
          params: { subscriptionId: "notes", resourceTypes: ["resources"] },
        }),
      }),
      TENANT_A,
    );
    expect(listening.status).toBe(200);
    expect(listening.headers.get("content-type")).toContain(
      "text/event-stream",
    );

    const reader = listening.body!.getReader();
    const decoder = new TextDecoder();
    let streamed = "";
    const waitFor = async (needle: string) => {
      while (!streamed.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) break;
        streamed += decoder.decode(value, { stream: true });
      }
    };

    // The server acknowledges the filter before anything is published.
    await waitFor("notifications/subscriptions/acknowledged");

    // This tool call runs in its own request, on its own server instance.
    const created = await callTool("create_note", { text: "Streamed note.", kind: "other" }, 101);
    expect(created.result.isError).toBeUndefined();

    await waitFor("notifications/resources/list_changed");
    expect(streamed).toContain("notifications/resources/list_changed");
    await reader.cancel();
  });
});









