import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Step 01 has no bindings; later steps add KV, D1, Neon and other bindings here.
export interface Env {}

// Created once when the Worker starts. The factory, not a server instance,
// is what the handler keeps: each request gets its own fresh McpServer.
const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);

    if (pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
