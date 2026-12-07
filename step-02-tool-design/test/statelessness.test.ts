import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src";

// The Workers types need a concrete Request generic to type `worker.fetch()`.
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

interface ListToolsPayload {
  jsonrpc: string;
  id: number;
  result: { tools: AdvertisedTool[] };
}

/** POST a JSON-RPC request to the real HTTP endpoint and parse the SSE reply. */
async function rpc(
  method: string,
  params: Record<string, unknown>,
  id: number,
): Promise<unknown> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  const ctx = createExecutionContext();
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);

  expect(response.status).toBe(200);

  const dataLine = (await response.text())
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data:"));

  expect(dataLine).toBeDefined();

  const payload = JSON.parse(dataLine!.slice("data:".length).trim()) as {
    jsonrpc: string;
    id: number;
  };

  expect(payload.jsonrpc).toBe("2.0");
  expect(payload.id).toBe(id);

  return payload;
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  id: number,
): Promise<ToolCallPayload> {
  return (await rpc("tools/call", { name, arguments: args }, id)) as ToolCallPayload;
}

async function listTools(id: number): Promise<ListToolsPayload> {
  return (await rpc("tools/list", {}, id)) as ListToolsPayload;
}

function textOf(payload: ToolCallPayload): string {
  return payload.result.content.map((item) => item.text).join("\n");
}

/** Pull the note id out of a create_note reply, failing the test if absent. */
function noteIdFrom(text: string): string {
  const match = text.match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  expect(match).not.toBeNull();
  return match![1]!;
}

describe("notes toolset", () => {
  // KV outlives a single request — even in tests — so wipe the namespace
  // before each test to keep count assertions honest.
  beforeEach(async () => {
    const listed = await env.NOTES.list({ prefix: "note:" });
    await Promise.all(listed.keys.map((key) => env.NOTES.delete(key.name)));
  });

  it("saves a note in KV and reads it back in a later request", async () => {
    const created = await callTool(
      "create_note",
      {
        text: "Called Ali at Karachi Foods, wants a price list on Friday.",
        kind: "call",
      },
      1,
    );
    expect(created.result.isError).toBeUndefined();
    expect(created.result.structuredContent).toMatchObject({ kind: "call" });

    const id = noteIdFrom(textOf(created));
    expect(created.result.structuredContent?.id).toBe(id);

    // Each request gets a fresh server instance, so this only passes when the
    // note went to KV: memory would be empty by the time this call arrives.
    const fetched = await callTool("get_note", { id }, 2);
    expect(fetched.result.isError).toBeUndefined();
    expect(textOf(fetched)).toContain("price list on Friday");
    expect(textOf(fetched)).toContain("(call, created");
    // The structured result carries the full text, not a preview.
    expect(fetched.result.structuredContent).toMatchObject({
      id,
      kind: "call",
      text: "Called Ali at Karachi Foods, wants a price list on Friday.",
    });
  });

  it("lists notes with previews and filters by kind", async () => {
    const callId = noteIdFrom(
      textOf(
        await callTool(
          "create_note",
          { text: "Send the Karachi Foods price list.", kind: "call" },
          1,
        ),
      ),
    );
    const emailId = noteIdFrom(
      textOf(
        await callTool(
          "create_note",
          { text: "Invoice 4092 chased by email.", kind: "email" },
          2,
        ),
      ),
    );

    const listed = await callTool("list_notes", {}, 3);
    const listText = textOf(listed);
    expect(listText).toContain("notes, newest first");
    expect(listText).toContain(callId);
    expect(listText).toContain(emailId);
    // The list shows a preview, not the whole note.
    expect(listText).toContain("Send the Karachi Foods price list.");

    const structured = listed.result.structuredContent as
      | { count: number; notes: Array<{ id: string; preview: string }> }
      | undefined;
    expect(structured?.count).toBe(2);
    expect(structured?.notes.map((note) => note.id)).toEqual(
      expect.arrayContaining([callId, emailId]),
    );
    // Previews stay short even when the note is long.
    expect(structured?.notes.every((note) => note.preview.length <= 80)).toBe(
      true,
    );

    const callsOnly = await callTool("list_notes", { kind: "call" }, 4);
    expect(textOf(callsOnly)).toContain(callId);
    expect(textOf(callsOnly)).not.toContain(emailId);
    expect(callsOnly.result.structuredContent).toMatchObject({ count: 1 });
  });

  it("returns a recoverable error for an unknown note id", async () => {
    const unknownId = "11111111-2222-3333-4444-555555555555";

    const fetched = await callTool("get_note", { id: unknownId }, 1);
    expect(fetched.result.isError).toBe(true);
    // The error says what happened and what to do next, so the model can
    // recover by listing the ids it does have.
    expect(textOf(fetched)).toContain("not found");
    expect(textOf(fetched)).toContain("list_notes");

    // delete_note reports a missing id the same way — and, being an error
    // result, it never reaches the KV delete.
    const deleted = await callTool("delete_note", { id: unknownId }, 2);
    expect(deleted.result.isError).toBe(true);
    expect(textOf(deleted)).toContain("not found");
    expect(textOf(deleted)).toContain("list_notes");
  });

  it("turns invalid input into an actionable error instead of a failure", async () => {
    // Every bad input comes back as a normal tool result with isError set:
    // the request succeeds, so the model reads the message and retries with
    // corrected arguments instead of the whole call failing.
    const missingText = await callTool("create_note", {}, 1);
    expect(missingText.result.isError).toBe(true);
    expect(textOf(missingText)).toContain("text");
    expect(textOf(missingText)).toContain("1 to 1000 characters");

    const tooLong = await callTool("create_note", { text: "x".repeat(1001) }, 2);
    expect(tooLong.result.isError).toBe(true);
    // The message states the limit, not just that a limit exists.
    expect(textOf(tooLong)).toContain("1000 characters or fewer");

    const badLimit = await callTool("list_notes", { limit: 500 }, 3);
    expect(badLimit.result.isError).toBe(true);
    expect(textOf(badLimit)).toContain("100 or fewer");

    const badId = await callTool("get_note", { id: "not-a-uuid" }, 4);
    expect(badId.result.isError).toBe(true);
    // The message points back at where valid ids come from.
    expect(textOf(badId)).toContain("create_note or list_notes");

    // None of these is a JSON-RPC protocol error: rpc() has already asserted
    // each reply carries a result with the matching id, never an `error` member.
    for (const payload of [missingText, tooLong, badLimit, badId]) {
      expect(payload).not.toHaveProperty("error");
      expect(payload.result.content[0]?.type).toBe("text");
    }
  });

  it("deletes a note so a later read reports it missing", async () => {
    const created = await callTool(
      "create_note",
      { text: "Scratch note to delete." },
      1,
    );
    const id = noteIdFrom(textOf(created));

    const deleted = await callTool("delete_note", { id }, 2);
    expect(deleted.result.isError).toBeUndefined();
    expect(textOf(deleted)).toContain("Deleted note");
    expect(deleted.result.structuredContent).toMatchObject({ id });

    const fetched = await callTool("get_note", { id }, 3);
    expect(fetched.result.isError).toBe(true);
    expect(textOf(fetched)).toContain("not found");
  });

  it("keeps 20 concurrent create_note calls distinct", async () => {
    const texts = Array.from(
      { length: 20 },
      (_, index) => `Rep note ${index + 1}`,
    );

    const created = await Promise.all(
      texts.map((text, index) => callTool("create_note", { text }, index + 1)),
    );

    const ids = created.map((payload) => noteIdFrom(textOf(payload)));
    expect(new Set(ids).size).toBe(texts.length);

    const listText = textOf(await callTool("list_notes", { limit: 100 }, 99));
    expect(listText).toContain("notes, newest first");
    for (const id of ids) {
      expect(listText).toContain(id);
    }
    for (const text of texts) {
      expect(listText).toContain(text);
    }
  });

  it("advertises output schemas and safety annotations", async () => {
    const { result } = await listTools(1);
    const byName = new Map(result.tools.map((tool) => [tool.name, tool]));

    for (const name of [
      "list_notes",
      "get_note",
      "create_note",
      "delete_note",
    ]) {
      const tool = byName.get(name);
      expect(tool, `missing tool ${name}`).toBeDefined();
      // Every tool publishes the shape of its structured content.
      expect(tool!.outputSchema?.type).toBe("object");
      expect(tool!.annotations?.openWorldHint).toBe(false);
    }

    // The read tools promise not to change anything; delete promises it
    // might. Hosts use exactly these two facts to decide what to confirm.
    expect(byName.get("list_notes")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("get_note")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("create_note")?.annotations?.readOnlyHint).toBe(false);
    expect(byName.get("delete_note")?.annotations?.destructiveHint).toBe(true);
    expect(byName.get("list_notes")?.annotations?.destructiveHint).toBe(false);
    expect(byName.get("create_note")?.annotations?.destructiveHint).toBe(
      false,
    );
  });
});
