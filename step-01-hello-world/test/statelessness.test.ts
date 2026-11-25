import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src";

// The Workers types need a concrete Request generic to type `worker.fetch()`.
const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

interface ToolCallPayload {
  jsonrpc: string;
  id: number;
  result: {
    content: Array<{ type: string; text: string }>;
    structuredContent?: { greeting?: string };
  };
}

async function callGreet(name: string, id: number): Promise<string> {
  const request = new IncomingRequest("http://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "greet", arguments: { name } },
    }),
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

  const payload = JSON.parse(
    dataLine!.slice("data:".length).trim(),
  ) as ToolCallPayload;

  expect(payload.jsonrpc).toBe("2.0");
  expect(payload.id).toBe(id);
  expect(payload.result.structuredContent?.greeting).toBe(`Hello, ${name}!`);
  expect(payload.result.content[0]?.text).toBe(`Hello, ${name}!`);

  return payload.result.content[0]!.text;
}

describe("stateless MCP server", () => {
  it("keeps 20 concurrent greet calls isolated", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `Learner ${index + 1}`,
    );

    const replies = await Promise.all(
      names.map((name, index) => callGreet(name, index + 1)),
    );

    expect(new Set(replies).size).toBe(names.length);
    expect(replies).toEqual(names.map((name) => `Hello, ${name}!`));
  });
});
