import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Step 02 adds Workers KV (NOTES); later steps add D1, Neon and other bindings
// here. Declaring them on the global Cloudflare.Env types the `env` import the
// tools use from "cloudflare:workers", and the export below types this Worker's
// fetch handler.
declare global {
  namespace Cloudflare {
    interface Env {
      NOTES: KVNamespace;
    }
  }
}

export type Env = Cloudflare.Env;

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
